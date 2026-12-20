import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import api from '../lib/api';
import toast from 'react-hot-toast';
import {
  UploadCloud, ChevronLeft, Building, FileText, CheckCircle2,
  PenTool, Check, Lock, X, Download, Printer,
  Package, Mail, User, MapPin, AlertCircle, Calendar, Plus, Trash2, RotateCcw,
  Search, RefreshCw, Building2, Sparkles, CheckSquare, Square, Layers
} from 'lucide-react';
import { getPdfUrl } from '../lib/pdfUtils';
import { useAuth } from '../context/AuthContext';

export default function AdminCreateKFCLogsheet() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, loading: authLoading } = useAuth();
  const currentUser = profile || user;

  const userRoles = (Array.isArray(currentUser?.roles) && currentUser.roles.length > 0
    ? currentUser.roles
    : (currentUser?.role ? [currentUser.role] : [])).map(r => String(r).toLowerCase().trim());
  const isSuperAdmin = userRoles.includes('superadmin') || currentUser?.role === 'superadmin';
  const hasSignaturePrivilege = isSuperAdmin || Boolean(currentUser?.can_sign_logsheet);
  const hasCreatePrivilege = isSuperAdmin || Boolean(currentUser?.can_create_kfc_logsheet);
  const hasKfcAccess = isSuperAdmin || hasCreatePrivilege || (Boolean(id) && hasSignaturePrivilege);

  const [loading, setLoading] = useState(Boolean(id));
  const [submitting, setSubmitting] = useState(false);
  const [isRedoing, setIsRedoing] = useState(() => {
    const sp = new URLSearchParams(location.search);
    return sp.get('redo') === '1' || sp.get('redo') === 'true';
  });
  const [currentLogsheet, setCurrentLogsheet] = useState(null);
  const [signatures, setSignatures] = useState([]);
  const [uploadingReport, setUploadingReport] = useState(false);

  // Digital Signing Modal State
  const [showSignModal, setShowSignModal] = useState(false);
  const [sigRole, setSigRole] = useState('');
  const [sigComment, setSigComment] = useState('');
  const [modalConfirmed, setModalConfirmed] = useState(false);
  const [isSigning, setIsSigning] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);

  // Streamlined KFC Logsheet Form State (strictly required fields)
  const [form, setForm] = useState({
    company_name: '',
    company_address: '',
    manufacturing_address: '', // Optional / not compulsory
    products: [{ name: '', code: '' }],
    remark: '', // Maps to comment/remark
    contact_person: '',
    contact_email: '',
    document_urls: [],
    confirmed: false
  });

  // KFC HQ Requested Franchises & Product Picker State
  const [requestedFranchises, setRequestedFranchises] = useState([]);
  const [kfcLoading, setKfcLoading] = useState(false);
  const [kfcError, setKfcError] = useState('');
  const [includeCompletedRequests, setIncludeCompletedRequests] = useState(false);
  const [franchiseSearchQuery, setFranchiseSearchQuery] = useState('');
  const [showFranchiseSuggestions, setShowFranchiseSuggestions] = useState(false);
  const [selectedFranchiseKey, setSelectedFranchiseKey] = useState('');
  const [pickedRequestIds, setPickedRequestIds] = useState([]);
  const [productPickerSearch, setProductPickerSearch] = useState('');
  const [autoFilledNotice, setAutoFilledNotice] = useState(null);
  const franchiseSearchRef = useRef(null);

  const selectedFranchise = useMemo(
    () => requestedFranchises.find(f => f.franchiseKey === selectedFranchiseKey) || null,
    [requestedFranchises, selectedFranchiseKey]
  );

  const filteredFranchises = useMemo(() => {
    const q = franchiseSearchQuery.trim().toLowerCase();
    if (!q) return requestedFranchises;
    return requestedFranchises.filter(f =>
      f.franchiseName?.toLowerCase().includes(q) ||
      f.contactPerson?.toLowerCase().includes(q) ||
      f.contactEmail?.toLowerCase().includes(q) ||
      f.companyAddress?.toLowerCase().includes(q) ||
      (f.products || []).some(p =>
        p.productName?.toLowerCase().includes(q) ||
        p.productCode?.toLowerCase().includes(q) ||
        p.supplier?.toLowerCase().includes(q)
      )
    );
  }, [requestedFranchises, franchiseSearchQuery]);

  const allRequestedProductCards = useMemo(() => {
    const list = [];
    for (const fran of requestedFranchises) {
      for (const p of (fran.products || [])) {
        list.push({ ...p, _franchise: fran });
      }
    }
    return list;
  }, [requestedFranchises]);

  const visiblePickerProducts = useMemo(() => {
    const base = selectedFranchise
      ? (selectedFranchise.products || []).map(p => ({ ...p, _franchise: selectedFranchise }))
      : allRequestedProductCards;
    const q = productPickerSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(p =>
      p.productName?.toLowerCase().includes(q) ||
      p.productCode?.toLowerCase().includes(q) ||
      p.supplier?.toLowerCase().includes(q) ||
      p.productCategory?.toLowerCase().includes(q) ||
      p.manufacturer?.toLowerCase().includes(q) ||
      p._franchise?.franchiseName?.toLowerCase().includes(q)
    );
  }, [selectedFranchise, allRequestedProductCards, productPickerSearch]);

  const syncFormProductsFromPicker = (fran, nextIds, prevProducts) => {
    const pickedSet = new Set(nextIds.map(String));
    const franProducts = fran?.products || [];
    const pickedRows = franProducts
      .filter(p => pickedSet.has(String(p.requestId)))
      .map(p => ({
        name: p.productName || '',
        code: p.productCode || p.referenceCode || '',
        kfc_request_id: p.requestId,
        supplier: p.supplier || '',
        category: p.productCategory || ''
      }));

    // Preserve any manually added custom rows that aren't bound to a KFC request
    const manualRows = (prevProducts || []).filter(p => !p.kfc_request_id && (p.name?.trim() || p.code?.trim()));
    const combined = [...pickedRows, ...manualRows];
    return combined.length > 0 ? combined : [{ name: '', code: '' }];
  };

  const handleSelectFranchise = (fran, specificRequestId = null) => {
    if (!fran) return;
    const allProducts = fran.products || [];
    let defaultIds = [];
    if (specificRequestId) {
      defaultIds = [String(specificRequestId)];
    } else {
      const pendingIds = allProducts.filter(p => !p.isCompleted).map(p => String(p.requestId));
      defaultIds = pendingIds.length > 0 ? pendingIds : allProducts.map(p => String(p.requestId));
    }

    const pickedItems = allProducts.filter(p => defaultIds.includes(String(p.requestId)));
    const firstMfgAddr = pickedItems.find(p => p.manufacturingAddress)?.manufacturingAddress || '';
    const noteComments = pickedItems.map(p => p.notes).filter(Boolean);

    setSelectedFranchiseKey(fran.franchiseKey);
    setFranchiseSearchQuery(fran.franchiseName);
    setShowFranchiseSuggestions(false);
    setPickedRequestIds(defaultIds);
    setProductPickerSearch('');

    setForm(prev => ({
      ...prev,
      company_name: fran.franchiseName || prev.company_name,
      contact_person: fran.contactPerson || prev.contact_person || '',
      contact_email: fran.contactEmail || prev.contact_email || '',
      company_address: fran.companyAddress || prev.company_address || '',
      manufacturing_address: firstMfgAddr || prev.manufacturing_address || '',
      remark: prev.remark?.trim()
        ? prev.remark
        : (noteComments.length > 0 ? `KFC HQ Product Request Notes: ${noteComments.join(' | ')}` : prev.remark),
      products: syncFormProductsFromPicker(fran, defaultIds, prev.products)
    }));

    const missingFields = [];
    if (!fran.contactPerson) missingFields.push('Contact Person');
    if (!fran.contactEmail) missingFields.push('Contact Email');
    if (!fran.companyAddress) missingFields.push('Company Address');

    setAutoFilledNotice({
      franchiseName: fran.franchiseName,
      loadedCount: defaultIds.length,
      missingFields
    });

    toast.success(`Loaded ${fran.franchiseName} (${defaultIds.length} requested ${defaultIds.length === 1 ? 'product' : 'products'})`);
  };

  const handleClearFranchiseSelection = () => {
    setSelectedFranchiseKey('');
    setFranchiseSearchQuery('');
    setPickedRequestIds([]);
    setAutoFilledNotice(null);
    setForm(prev => ({
      ...prev,
      company_name: '',
      contact_person: '',
      contact_email: '',
      company_address: '',
      manufacturing_address: '',
      products: [{ name: '', code: '' }]
    }));
  };

  const handleTogglePickedProduct = (prodItem) => {
    if (!selectedFranchise || selectedFranchise.franchiseKey !== prodItem._franchise?.franchiseKey) {
      handleSelectFranchise(prodItem._franchise, prodItem.requestId);
      return;
    }

    const rid = String(prodItem.requestId);
    const exists = pickedRequestIds.includes(rid);
    const nextIds = exists
      ? pickedRequestIds.filter(idVal => idVal !== rid)
      : [...pickedRequestIds, rid];

    setPickedRequestIds(nextIds);
    setForm(prev => {
      const nextProducts = syncFormProductsFromPicker(selectedFranchise, nextIds, prev.products);
      const nextMfg = !prev.manufacturing_address && !exists && prodItem.manufacturingAddress
        ? prodItem.manufacturingAddress
        : prev.manufacturing_address;
      return {
        ...prev,
        manufacturing_address: nextMfg,
        products: nextProducts
      };
    });
  };

  const handleSelectAllPicked = () => {
    if (!selectedFranchise) return;
    const allIds = (selectedFranchise.products || []).map(p => String(p.requestId));
    setPickedRequestIds(allIds);
    setForm(prev => ({
      ...prev,
      products: syncFormProductsFromPicker(selectedFranchise, allIds, prev.products)
    }));
  };

  const handleClearPicked = () => {
    if (!selectedFranchise) return;
    setPickedRequestIds([]);
    setForm(prev => ({
      ...prev,
      products: syncFormProductsFromPicker(selectedFranchise, [], prev.products)
    }));
  };

  const handleAddProduct = () => {
    setForm(prev => ({
      ...prev,
      products: [...(prev.products || []), { name: '', code: '' }]
    }));
  };

  const handleRemoveProduct = (index) => {
    const target = form.products?.[index];
    if (target?.kfc_request_id) {
      setPickedRequestIds(ids => ids.filter(idVal => idVal !== String(target.kfc_request_id)));
    }
    setForm(prev => {
      const updated = [...(prev.products || [])];
      updated.splice(index, 1);
      return {
        ...prev,
        products: updated.length > 0 ? updated : [{ name: '', code: '' }]
      };
    });
  };

  const handleProductChange = (index, field, value) => {
    setForm(prev => {
      const updated = [...(prev.products || [])];
      updated[index] = { ...updated[index], [field]: value };
      return { ...prev, products: updated };
    });
  };

  // Signatories Matrix
  const signatories = [
    { roleKey: 'Mufti', label: 'Mufti / Shariah Signatory', signature: currentLogsheet?.mufti_signature, name: currentLogsheet?.mufti_sign_name, date: currentLogsheet?.mufti_sign_date },
    { roleKey: 'Ceo', label: 'CEO / Executive Signatory', signature: currentLogsheet?.ceo_signature, name: currentLogsheet?.ceo_sign_name, date: currentLogsheet?.ceo_sign_date },
    { roleKey: 'Manager', label: 'Manager / Technical Signatory', signature: currentLogsheet?.manager_signature, name: currentLogsheet?.manager_sign_name, date: currentLogsheet?.manager_sign_date },
    { roleKey: 'Mufti2', label: 'Mufti 2 / Secondary Shariah', signature: currentLogsheet?.mufti2_signature, name: currentLogsheet?.mufti2_sign_name, date: currentLogsheet?.mufti2_sign_date },
  ];

  const totalSignedCount = signatories.filter(s => !!s.signature).length;
  const isReadOnly = Boolean(currentLogsheet) && !isRedoing;
  const isApproved = currentLogsheet?.status === 'Completed' || currentLogsheet?.status === 'Approved';

  const userRole = (currentUser?.role || '').toLowerCase();
  const userUsername = (currentUser?.username || '').toLowerCase();
  const userFullName = (currentUser?.full_name || '').toLowerCase();
  const isMuftiUser = userRole === 'mufti' || userRole === 'shariah' || userUsername.includes('mufti') || userFullName.includes('mufti');

  const matchedSignature = (signatures || []).find(s =>
    (s.user_id && (s.user_id === currentUser?.id || s.user_id === currentUser?._id)) ||
    (s.username && currentUser?.username && s.username.toLowerCase() === currentUser.username.toLowerCase()) ||
    (s.username && currentUser?.email && s.username.toLowerCase() === currentUser.email.split('@')[0].toLowerCase()) ||
    (s.name && currentUser?.full_name && s.name.toLowerCase() === currentUser.full_name.toLowerCase()) ||
    (s.name && currentUser?.username && s.name.toLowerCase() === currentUser.username.toLowerCase())
  );

  const userSignature = matchedSignature || (currentUser?.signature_url ? {
    name: currentUser?.full_name || currentUser?.username || 'Authorized Signatory',
    signature_url: currentUser.signature_url
  } : null);

  // Load signature profiles
  useEffect(() => {
    api.get('/api/signatures')
      .then(res => setSignatures(Array.isArray(res) ? res : (res?.data || [])))
      .catch(() => {});
  }, []);

  // Load KFC HQ franchises that requested products (only franchises with product requests)
  const loadKfcRequestedFranchises = async (showCompleted = includeCompletedRequests) => {
    if (!hasKfcAccess) return;
    setKfcLoading(true);
    setKfcError('');
    try {
      const res = await api.get('/api/application-logsheets/kfc/requested-franchises', {
        params: { includeCompleted: showCompleted ? 'true' : 'false' }
      });
      const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
      setRequestedFranchises(list);
    } catch (err) {
      setKfcError(err.message || 'Unable to load KFC HQ product requests.');
    } finally {
      setKfcLoading(false);
    }
  };

  useEffect(() => {
    if (!hasKfcAccess || isReadOnly) return;
    let cancelled = false;
    api.get('/api/application-logsheets/kfc/requested-franchises', {
      params: { includeCompleted: includeCompletedRequests ? 'true' : 'false' }
    })
      .then(res => {
        if (cancelled) return;
        const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
        setRequestedFranchises(list);
        setKfcError('');
      })
      .catch(err => {
        if (!cancelled) setKfcError(err.message || 'Unable to load KFC HQ product requests.');
      });
    return () => { cancelled = true; };
  }, [hasKfcAccess, isReadOnly, includeCompletedRequests]);

  // Close franchise suggestions dropdown when clicking outside
  useEffect(() => {
    const onOutside = (e) => {
      if (franchiseSearchRef.current && !franchiseSearchRef.current.contains(e.target)) {
        setShowFranchiseSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  // Fetch Logsheet when viewing existing ID
  const fetchLogsheet = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await api.get(`/api/application-logsheets/${id}`);
      const log = res.data?.data || res.data;
      if (log) {
        setCurrentLogsheet(log);
        let products = [];
        if (Array.isArray(log.products_list) && log.products_list.length > 0) {
          products = log.products_list.map(p => ({
            name: p.name || '',
            code: p.code || '',
            ...(p.request_id ? { kfc_request_id: p.request_id } : {}),
            ...(p.supplier ? { supplier: p.supplier } : {}),
            ...(p.category ? { category: p.category } : {})
          }));
        } else if (log.product_name) {
          const names = log.product_name.split(',').map(s => s.trim()).filter(Boolean);
          const codes = (log.product_code || '').split(',').map(s => s.trim());
          if (names.length > 1) {
            products = names.map((name, i) => ({
              name,
              code: codes[i] || ''
            }));
          } else {
            products = [{
              name: log.product_name || '',
              code: log.product_code || ''
            }];
          }
        } else {
          products = [{ name: '', code: '' }];
        }

        setForm({
          company_name: log.company_name || '',
          company_address: log.company_address || '',
          manufacturing_address: log.manufacturing_address || '',
          products: products,
          remark: log.comment || '',
          contact_person: log.contact_person || '',
          contact_email: log.contact_email || '',
          document_urls: Array.isArray(log.document_urls) ? log.document_urls : (log.document_url ? [{ name: 'Audit Document', url: log.document_url }] : []),
          confirmed: false
        });
        if (Array.isArray(log.kfc_request_ids) && log.kfc_request_ids.length > 0) {
          setPickedRequestIds(log.kfc_request_ids.map(String));
        }
        if (log.kfc_franchise_name || log.company_name) {
          setFranchiseSearchQuery(log.kfc_franchise_name || log.company_name);
        }
      }
    } catch (err) {
      toast.error('Failed to load KFC logsheet');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    if (sp.get('redo') === '1' || sp.get('redo') === 'true') {
      setIsRedoing(true);
    }
  }, [location.search]);

  useEffect(() => {
    if (id) {
      fetchLogsheet();
    }
  }, [id]);

  // Upload Audit Supporting Documents
  const handleFileChange = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    setUploadingReport(true);
    const toastId = toast.loading('Uploading document(s)...');
    try {
      const uploadedDocs = [];
      for (const file of files) {
        const formData = new FormData();
        formData.append('file', file);
        formData.append('document_type', 'audit_report');

        const res = await api.post('/api/upload', formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });

        const docUrl = res.data?.url || res.data?.fileUrl || res.data?.secure_url || res.data?.data?.url;
        if (docUrl) {
          uploadedDocs.push({
            name: file.name,
            url: docUrl,
            uploaded_at: new Date()
          });
        }
      }

      setForm(prev => ({
        ...prev,
        document_urls: [...(prev.document_urls || []), ...uploadedDocs]
      }));

      toast.success(`${uploadedDocs.length} document(s) uploaded successfully!`, { id: toastId });
    } catch (err) {
      toast.error('Failed to upload document(s)', { id: toastId });
      console.error(err);
    } finally {
      setUploadingReport(false);
      e.target.value = '';
    }
  };

  const handleRemoveDocument = (idx) => {
    setForm(prev => {
      const nextDocs = [...(prev.document_urls || [])];
      nextDocs.splice(idx, 1);
      return {
        ...prev,
        document_urls: nextDocs
      };
    });
  };

  // Submit KFC Logsheet (Strictly validated for the 8 details, product code optional, multiple products supported)
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!form.company_name?.trim()) {
      return toast.error('Company Name is required');
    }
    if (!form.company_address?.trim()) {
      return toast.error('Company Address is required');
    }
    if (!form.contact_person?.trim()) {
      return toast.error('Contact Person is required');
    }
    if (!form.contact_email?.trim()) {
      return toast.error('Contact Email is required');
    }

    const validProducts = (form.products || []).filter(p => p.name && p.name.trim() !== '');
    if (validProducts.length === 0) {
      return toast.error('Please enter at least one Product Name');
    }

    if (!form.confirmed) {
      return toast.error('Please check the confirmation box before submitting');
    }

    setSubmitting(true);
    try {
      const payload = {
        company_name: form.company_name.trim(),
        company_address: form.company_address.trim(),
        manufacturing_address: (form.manufacturing_address || '').trim(),
        products_list: validProducts.map(p => ({
          name: p.name.trim(),
          code: (p.code || '').trim(),
          ...(p.kfc_request_id ? { request_id: String(p.kfc_request_id) } : {}),
          ...(p.supplier ? { supplier: p.supplier } : {}),
          ...(p.category ? { category: p.category } : {})
        })),
        kfc_franchise_name: selectedFranchise?.franchiseName || form.company_name.trim(),
        kfc_request_ids: Array.from(new Set([
          ...pickedRequestIds.map(String),
          ...validProducts.map(p => p.kfc_request_id).filter(Boolean).map(String)
        ])),
        product_name: validProducts.map(p => p.name.trim()).join(', '),
        product_code: validProducts.map(p => (p.code || '').trim()).filter(Boolean).join(', '),
        comment: (form.remark || '').trim(),
        contact_person: form.contact_person.trim(),
        contact_email: form.contact_email.trim(),
        document_urls: form.document_urls || [],
        source_type: 'kfc',
        logsheet_type: 'kfc',
        is_kfc: true,
        certificate_type: 'KFC Logsheet',
        certificate_standard: 'KFC Logsheet',
        status: currentLogsheet?.status || 'Waiting for Signature',
        ...(isRedoing || Boolean(currentLogsheet?._id) ? {
          _id: currentLogsheet?._id,
          id: currentLogsheet?._id,
          clear_signatures: false,
          is_redo: true
        } : {})
      };

      const res = await api.post('/api/application-logsheets/kfc', payload);
      const createdId = res.data?.data?._id || res.data?._id || currentLogsheet?._id;
      if (isRedoing) {
        toast.success('🍗 KFC Logsheet updated! Existing signed signatures have been preserved.');
        setIsRedoing(false);
        await fetchLogsheet();
        navigate(`/logsheet/kfc/${createdId}`, { replace: true });
      } else {
        toast.success('🍗 KFC Logsheet created successfully and moved to Waiting for Signature!');
        if (createdId) {
          navigate(`/logsheet/kfc/${createdId}`);
        } else {
          navigate('/logsheet/waiting-signature');
        }
      }
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Failed to create KFC Logsheet');
    } finally {
      setSubmitting(false);
    }
  };

  // Digital Sign Modal
  const openSigningModal = (preselectedRole = '') => {
    if (preselectedRole) {
      setSigRole(preselectedRole);
    } else {
      const firstUnsigned = signatories.find(s => !s.signature);
      if (firstUnsigned) setSigRole(firstUnsigned.roleKey);
    }
    setModalConfirmed(false);
    setSigComment('');
    setShowSignModal(true);
  };

  const handleApplySignature = async () => {
    if (!sigRole) {
      return toast.error('Please select a signatory role');
    }
    if (!modalConfirmed) {
      return toast.error('Please check the confirmation box before applying signature');
    }
    if (!userSignature) {
      return toast.error('No authenticated digital signature available. Please configure in Signatures page.');
    }
    if (isMuftiUser && (sigRole === 'Ceo' || sigRole === 'Manager')) {
      return toast.error('Mufti signatories cannot sign for CEO or Technical Auditor roles');
    }

    setIsSigning(true);
    try {
      const signerFullName = currentUser?.full_name || userSignature?.name || currentUser?.username || 'Authorized Signatory';
      await api.put(`/api/application-logsheets/${currentLogsheet._id}/sign`, {
        role: sigRole,
        signature_url: userSignature.signature_url,
        signature_name: signerFullName,
        comment: sigComment
      });

      toast.success(`🍗 KFC Logsheet signed successfully as ${sigRole}!`);
      setShowSignModal(false);
      setModalConfirmed(false);
      setSigComment('');
      fetchLogsheet();
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Failed to apply signature');
    } finally {
      setIsSigning(false);
    }
  };

  // Final Action: "Approve KFC Logsheet" (No certificate required, workflow completes here)
  const handleApproveKfcLogsheet = async () => {
    if (!hasSignaturePrivilege) {
      return toast.error('You do not have the Signature Privilege required to approve KFC logsheets.');
    }
    if (totalSignedCount < 4) {
      return toast.error(`All 4 committee signatures are strictly required for KFC Logsheet approval. (Currently ${totalSignedCount}/4 signed).`);
    }

    const isConfirmed = window.confirm(
      `Approve KFC Logsheet for "${currentLogsheet?.company_name || form.company_name}"?\n\n` +
      `All 4 committee signatures have been verified.\n` +
      `This will mark the KFC Logsheet as Approved / Completed and move it to Manage Logsheets.\n` +
      `No certificate will be generated (workflow journey completes here).`
    );
    if (!isConfirmed) return;

    setIsFinalizing(true);
    try {
      try {
        await api.put(`/api/application-logsheets/${currentLogsheet._id}/sign`, {
          finalizeSignOff: true,
          is_kfc: true
        });
      } catch (signErr) {
        await api.put(`/api/application-logsheets/${currentLogsheet._id}/status`, {
          status: 'Completed',
          force: true
        });
      }

      setCurrentLogsheet(prev => ({ ...prev, status: 'Completed' }));
      toast.success('🍗 KFC Logsheet approved successfully! Workflow completed.');
      navigate('/logsheet/manage');
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || 'Failed to approve KFC logsheet');
    } finally {
      setIsFinalizing(false);
    }
  };

  // Auth Loading
  if (authLoading) {
    return (
      <div style={{ padding: 60, textAlign: 'center' }}>
        <div className="spinner" style={{ margin: '0 auto 12px' }} />
        <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Verifying authorization...</div>
      </div>
    );
  }

  // Access Restriction
  if (!hasKfcAccess) {
    return (
      <div style={{ maxWidth: 700, margin: '60px auto', padding: '0 20px' }}>
        <div style={{
          background: '#fff',
          border: '1.5px solid #fecaca',
          borderRadius: 16,
          padding: 36,
          textAlign: 'center',
          boxShadow: '0 10px 25px -5px rgba(220, 38, 38, 0.1)'
        }}>
          <div style={{
            width: 64,
            height: 64,
            borderRadius: '50%',
            background: '#fef2f2',
            color: '#dc2626',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 16px'
          }}>
            <Lock size={32} />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 800, color: '#991b1b', marginBottom: 8 }}>
            🍗 KFC Logsheet Access Restricted
          </h2>
          <p style={{ fontSize: 14, color: '#64748b', lineHeight: 1.6, maxWidth: 500, margin: '0 auto 24px' }}>
            The <strong>KFC Logsheet</strong> is a restricted special grant feature. Your account has not been assigned the
            <code style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: 4, margin: '0 4px', color: '#0f172a' }}>KFC Logsheet Privilege</code> or
            <code style={{ background: '#f1f5f9', padding: '2px 6px', borderRadius: 4, margin: '0 4px', color: '#0f172a' }}>Signature Privilege</code>.
            Please contact a Superadmin to grant this permission.
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
            <button
              onClick={() => navigate('/dashboard')}
              className="btn btn-primary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              <ChevronLeft size={16} /> Return to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div style={{ padding: 60, textAlign: 'center' }}>
        <div className="spinner" style={{ margin: '0 auto 12px' }} />
        <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading KFC Logsheet...</div>
      </div>
    );
  }

  const refNumber = currentLogsheet?.logsheet_number || currentLogsheet?.direct_ref || (currentLogsheet?._id ? `KFC-${String(currentLogsheet._id).slice(-6).toUpperCase()}` : 'NEW');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 1100, margin: '0 auto' }}>
      {/* Top Header Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="btn btn-ghost btn-sm"
            style={{ borderRadius: 8, height: 38, border: '1px solid #e2e8f0', background: '#fff' }}
          >
            <ChevronLeft size={16} />
          </button>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                🍗 KFC Logsheet
              </h1>
              <span className="badge badge-orange" style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 20 }}>
                Special Grant
              </span>
              {currentLogsheet?.status && (
                <span className={`badge ${isApproved ? 'badge-green' : 'badge-orange'}`} style={{ fontSize: 12 }}>
                  {isApproved ? 'Approved' : currentLogsheet.status}
                </span>
              )}
            </div>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '2px 0 0' }}>
              Special grant privileged evaluation form for KFC Halal products and committee sign-off.
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {Boolean(currentLogsheet) && !isRedoing && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Are you sure you want to redo this KFC logsheet? You will be able to edit all details while keeping existing signed signatures.')) {
                  setIsRedoing(true);
                }
              }}
              className="btn btn-outline btn-sm"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontWeight: 700,
                color: '#b45309',
                borderColor: '#f59e0b',
                background: '#fffbeb'
              }}
            >
              <RotateCcw size={14} /> Redo Logsheet
            </button>
          )}
          {isReadOnly && (
            <button
              type="button"
              onClick={() => window.print()}
              className="btn btn-ghost btn-sm"
              style={{ border: '1px solid #cbd5e1', background: '#fff', display: 'flex', alignItems: 'center', gap: 6 }}
            >
              <Printer size={14} /> Print / Save PDF
            </button>
          )}
          <Link to="/logsheet/manage" className="btn btn-ghost btn-sm" style={{ border: '1px solid #e2e8f0', background: '#fff' }}>
            Manage Logsheets
          </Link>
          <Link to="/logsheet/waiting-signature" className="btn btn-ghost btn-sm" style={{ border: '1px solid #e2e8f0', background: '#fff' }}>
            Waiting for Signature
          </Link>
        </div>
      </div>

      {/* Main Document Card */}
      <div className="card" style={{ padding: 0, overflow: 'hidden', border: '1px solid #e2e8f0', borderRadius: 14, boxShadow: '0 4px 16px rgba(0,0,0,0.06)', background: '#fff' }}>
        
        {/* Document Header Ribbon */}
        <div style={{ background: 'linear-gradient(135deg, #b91c1c 0%, #dc2626 50%, #ea580c 100%)', color: '#fff', padding: '24px 30px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
            <div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(255,255,255,0.2)', color: '#ffffff', padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', marginBottom: 8, border: '1px solid rgba(255,255,255,0.3)' }}>
                🍗 KFC EVALUATION &amp; CERTIFICATION LOGSHEET
              </div>
              <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0, color: '#ffffff', letterSpacing: '-0.02em' }}>
                Halal Food Authority — KFC Logsheet
              </h2>
              <p style={{ fontSize: 13, color: '#fef2f2', margin: '4px 0 0' }}>
                Streamlined KFC product evaluation record and 4-committee sign-off decision file.
              </p>
            </div>

            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 11, color: '#fee2e2', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600 }}>Logsheet Ref</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: '#ffffff', marginTop: 2 }}>
                #{refNumber}
              </div>
              <div style={{ fontSize: 12, color: '#fecaca', marginTop: 2 }}>
                Workflow: <strong>Special Grant (No Direct Cert Required)</strong>
              </div>
            </div>
          </div>
        </div>

        {/* ─── CASE A: READ-ONLY / SIGNING VIEW (when viewing existing logsheet) ─── */}
        {isReadOnly ? (
          <div style={{ padding: '30px', display: 'flex', flexDirection: 'column', gap: 24 }}>
            
            {/* The 8 KFC Details Grid */}
            <div style={{ background: '#ffffff', borderRadius: 12, border: '1px solid #e2e8f0', padding: '22px 24px', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
              <h3 style={{ fontSize: 14, fontWeight: 800, color: '#0f172a', borderBottom: '1.5px solid #f1f5f9', paddingBottom: 10, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                <Building size={16} style={{ color: '#dc2626' }} />
                KFC Logsheet Details
              </h3>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
                
                {/* 1. Company Name */}
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    1. Company Name
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', marginTop: 4 }}>
                    {form.company_name || '—'}
                  </div>
                </div>

                {/* 2. Contact Person & Email */}
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    2. Contact Person &amp; Email
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <User size={14} style={{ color: '#64748b' }} /> {form.contact_person || '—'}
                  </div>
                  <div style={{ fontSize: 12.5, color: '#dc2626', fontWeight: 600, marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Mail size={13} /> {form.contact_email || '—'}
                  </div>
                </div>

                {/* 3. Company Address */}
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', gridColumn: '1 / -1' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    3. Company Address
                  </div>
                  <div style={{ fontSize: 13.5, color: '#1e293b', marginTop: 4, fontWeight: 500, lineHeight: 1.5 }}>
                    {form.company_address || '—'}
                  </div>
                </div>

                {/* 4. Manufacturing Address (Optional) */}
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', gridColumn: '1 / -1' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    4. Manufacturing Address <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 500 }}>(Optional)</span>
                  </div>
                  <div style={{ fontSize: 13.5, color: form.manufacturing_address ? '#1e293b' : '#94a3b8', marginTop: 4, fontWeight: 500, lineHeight: 1.5 }}>
                    {form.manufacturing_address || 'Not specified (optional)'}
                  </div>
                </div>

                {/* 5. Products List */}
                <div style={{ background: '#f8fafc', padding: '16px 18px', borderRadius: 8, border: '1px solid #e2e8f0', gridColumn: '1 / -1' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Package size={14} style={{ color: '#dc2626' }} />
                    5. Products Evaluated ({(form.products || []).length})
                  </div>

                  <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ background: '#f1f5f9', textAlign: 'left', borderBottom: '1.5px solid #cbd5e1' }}>
                          <th style={{ padding: '8px 14px', width: 45, color: '#475569', fontWeight: 700 }}>#</th>
                          <th style={{ padding: '8px 14px', color: '#0f172a', fontWeight: 700 }}>Product Name</th>
                          <th style={{ padding: '8px 14px', width: 240, color: '#475569', fontWeight: 700 }}>Product Code</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(form.products || []).map((p, idx) => (
                          <tr key={idx} style={{ borderBottom: idx === (form.products || []).length - 1 ? 'none' : '1px solid #f1f5f9', background: idx % 2 === 0 ? '#fff' : '#fafafa' }}>
                            <td style={{ padding: '10px 14px', fontWeight: 700, color: '#64748b' }}>{idx + 1}</td>
                            <td style={{ padding: '10px 14px', fontWeight: 700, color: '#0f172a' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <Package size={14} style={{ color: '#dc2626', flexShrink: 0 }} />
                                <span>{p.name || '—'}</span>
                              </div>
                            </td>
                            <td style={{ padding: '10px 14px' }}>
                              {p.code ? (
                                <code style={{ background: '#e2e8f0', padding: '3px 8px', borderRadius: 6, fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                                  {p.code}
                                </code>
                              ) : (
                                <span style={{ color: '#94a3b8', fontSize: 12, fontStyle: 'italic' }}>Not specified</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* 7. Comment / Remark */}
                <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', gridColumn: '1 / -1' }}>
                  <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    7. Comment / Remark &amp; Committee Notes
                  </div>
                  <div style={{ fontSize: 13.5, color: '#1e293b', marginTop: 4, fontWeight: 500, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {form.remark || currentLogsheet?.comment || '—'}
                  </div>
                </div>

                {/* 8. Attached Documents */}
                {form.document_urls && form.document_urls.length > 0 && (
                  <div style={{ background: '#f8fafc', padding: '14px 16px', borderRadius: 8, border: '1px solid #e2e8f0', gridColumn: '1 / -1' }}>
                    <div style={{ fontSize: 11, color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>
                      8. Supporting Documents ({form.document_urls.length})
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {form.document_urls.map((doc, idx) => (
                        <a
                          key={idx}
                          href={getPdfUrl(doc.url)}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '6px 12px',
                            background: '#fff',
                            border: '1px solid #cbd5e1',
                            borderRadius: 6,
                            fontSize: 12.5,
                            color: '#0f172a',
                            fontWeight: 600,
                            textDecoration: 'none'
                          }}
                        >
                          <Download size={13} style={{ color: '#dc2626' }} />
                          {doc.name || `Attachment_${idx + 1}.pdf`}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Committee Signatures Matrix (4 Required) */}
            <div style={{ borderTop: '2px solid #e2e8f0', paddingTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                  <h4 style={{ fontSize: 15, fontWeight: 800, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <PenTool size={18} style={{ color: '#dc2626' }} />
                    Committee Signatures (4 Required)
                  </h4>
                  <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '2px 0 0' }}>
                    Official digital signatures applied by authorized Shariah &amp; Management committee members.
                  </p>
                </div>
                {totalSignedCount < 4 && hasSignaturePrivilege && !isApproved && (
                  <button
                    onClick={() => openSigningModal()}
                    className="btn btn-outline btn-sm"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#dc2626', borderColor: '#fca5a5' }}
                  >
                    <PenTool size={14} /> Add Signature
                  </button>
                )}
              </div>

              {/* 4-Role Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16 }}>
                {signatories.map((s, idx) => (
                  <div
                    key={idx}
                    style={{
                      border: `1.5px solid ${s.signature ? '#86efac' : '#e2e8f0'}`,
                      borderRadius: 10,
                      padding: 16,
                      background: s.signature ? '#f0fdf4' : '#fafafa',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      minHeight: 170
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: s.signature ? '#166534' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                          {s.label}
                        </span>
                        {s.signature ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: '#16a34a', background: '#dcfce7', padding: '2px 8px', borderRadius: 10 }}>
                            <Check size={12} /> Signed
                          </span>
                        ) : (
                          <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8', background: '#f1f5f9', padding: '2px 8px', borderRadius: 10 }}>
                            Pending
                          </span>
                        )}
                      </div>

                      {s.signature ? (
                        <div style={{ marginTop: 8 }}>
                          <div style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: 6, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', height: 50, marginBottom: 8 }}>
                            <img
                              src={getPdfUrl(s.signature)}
                              alt={`${s.label} Signature`}
                              style={{ maxHeight: 40, maxWidth: '100%', objectFit: 'contain' }}
                            />
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a' }}>{s.name || 'Authorised Signatory'}</div>
                          <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                            {s.date ? new Date(s.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                          </div>
                        </div>
                      ) : (
                        <div style={{ height: 80, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', border: '1.5px dashed #cbd5e1', borderRadius: 6, margin: '8px 0', background: '#fff' }}>
                          <PenTool size={18} style={{ color: '#94a3b8', marginBottom: 4 }} />
                          <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 500 }}>Awaiting Signature</span>
                        </div>
                      )}
                    </div>

                    {!s.signature && (
                      <div style={{ marginTop: 8 }}>
                        {!hasSignaturePrivilege ? (
                          <button
                            type="button"
                            disabled
                            className="btn btn-outline btn-sm"
                            style={{ width: '100%', fontSize: 11, padding: '6px 10px', opacity: 0.5, cursor: 'not-allowed', background: '#f8fafc', color: '#64748b', borderColor: '#cbd5e1' }}
                            title="Signature Privilege required to sign logsheets"
                          >
                            <Lock size={12} style={{ marginRight: 4 }} /> Privilege Required
                          </button>
                        ) : isMuftiUser && (s.roleKey === 'Ceo' || s.roleKey === 'Manager') ? (
                          <button
                            type="button"
                            disabled
                            className="btn btn-outline btn-sm"
                            style={{ width: '100%', fontSize: 11, padding: '6px 10px', opacity: 0.5, cursor: 'not-allowed', background: '#fef2f2', color: '#991b1b', borderColor: '#fca5a5' }}
                          >
                            Restricted (Mufti)
                          </button>
                        ) : userSignature ? (
                          <button
                            type="button"
                            onClick={() => openSigningModal(s.roleKey)}
                            className="btn btn-outline btn-sm"
                            style={{ width: '100%', fontSize: 12, padding: '6px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, color: '#dc2626', borderColor: '#dc2626', fontWeight: 700 }}
                          >
                            <PenTool size={13} /> Sign as {s.roleKey}
                          </button>
                        ) : (
                          <Link
                            to="/signatures"
                            className="btn btn-outline btn-sm"
                            style={{ width: '100%', fontSize: 11, padding: '6px 10px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, textDecoration: 'none', color: '#64748b', borderColor: '#cbd5e1' }}
                            title="Upload signature in Signatures page first"
                          >
                            <PenTool size={12} /> Configure Signature
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* ACTION BLOCK: APPROVE KFC LOGSHEET */}
              <div
                style={{
                  marginTop: 24,
                  padding: 18,
                  background: isApproved ? '#f0fdf4' : totalSignedCount === 4 ? '#f0fdf4' : '#fffbeb',
                  borderRadius: 10,
                  border: `1.5px solid ${isApproved ? '#86efac' : totalSignedCount === 4 ? '#bbf7d0' : '#fde68a'}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 12
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: isApproved || totalSignedCount === 4 ? '#14532d' : '#92400e' }}>
                    {isApproved
                      ? 'KFC Logsheet Approved & Completed'
                      : totalSignedCount === 4
                      ? 'Committee Review & Signatures Ready'
                      : 'Committee Signatures Pending'}
                  </div>
                  <div style={{ fontSize: 12, color: isApproved || totalSignedCount === 4 ? '#166534' : '#b45309', marginTop: 2 }}>
                    {isApproved
                      ? 'All 4 committee signatures verified and KFC logsheet officially approved. Workflow journey is completed.'
                      : totalSignedCount === 4
                      ? 'All 4 committee signatures collected. Click "Approve KFC Logsheet" to complete review and move to Manage Logsheets. (No certificate required).'
                      : `Requires all 4 signatures — currently ${totalSignedCount}/4 signed.`}
                  </div>
                </div>

                {isApproved ? (
                  <button
                    type="button"
                    disabled
                    className="btn"
                    style={{
                      background: '#dcfce7',
                      border: '1.5px solid #86efac',
                      color: '#15803d',
                      fontWeight: 800,
                      padding: '10px 24px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      borderRadius: 10,
                      cursor: 'not-allowed'
                    }}
                  >
                    <CheckCircle2 size={16} strokeWidth={2.5} style={{ color: '#16a34a' }} />
                    Approved
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleApproveKfcLogsheet}
                    disabled={isFinalizing || totalSignedCount < 4 || !hasSignaturePrivilege}
                    className="btn btn-primary"
                    style={{
                      background: totalSignedCount === 4 && hasSignaturePrivilege ? 'linear-gradient(135deg, #15803d, #16a34a)' : '#cbd5e1',
                      borderColor: totalSignedCount === 4 && hasSignaturePrivilege ? '#15803d' : '#cbd5e1',
                      color: totalSignedCount === 4 && hasSignaturePrivilege ? '#fff' : '#64748b',
                      fontWeight: 800,
                      padding: '10px 22px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      borderRadius: 10,
                      cursor: totalSignedCount === 4 && hasSignaturePrivilege ? 'pointer' : 'not-allowed'
                    }}
                  >
                    {isFinalizing ? (
                      <span className="spinner-white" />
                    ) : (
                      <>
                        <CheckCircle2 size={16} strokeWidth={2.5} />
                        Approve KFC Logsheet
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

          </div>
        ) : (
          /* ─── CASE B: STREAMLINED CREATION FORM (with KFC HQ Franchise Search & Requested Products Picker) ─── */
          <form onSubmit={handleSubmit} noValidate style={{ padding: '32px 36px', display: 'flex', flexDirection: 'column', gap: 24 }}>
            
            {/* ── KFC HQ Franchise Search Panel (Only franchises with product requests appear) ── */}
            <div style={{ background: 'linear-gradient(135deg, #fff5f5 0%, #fffbeb 100%)', border: '1.5px solid #fecaca', borderRadius: 14, padding: '20px 22px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Sparkles size={17} style={{ color: '#dc2626' }} />
                    <span style={{ fontSize: 15, fontWeight: 800, color: '#7f1d1d' }}>
                      Search Franchise (Accepted KFC Products)
                    </span>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 9px', borderRadius: 20, background: '#fee2e2', color: '#991b1b', border: '1px solid #fca5a5' }}>
                      {kfcLoading ? 'Syncing KFC HQ...' : `${requestedFranchises.length} ${requestedFranchises.length === 1 ? 'Franchise' : 'Franchises'} • ${allRequestedProductCards.length} Accepted ${allRequestedProductCards.length === 1 ? 'Product' : 'Products'}`}
                    </span>
                  </div>
                  <p style={{ fontSize: 12.5, color: '#991b1b', margin: '4px 0 0', opacity: 0.9 }}>
                    Type to search — only franchises with products accepted from KFC HQ appear here. Selecting one auto-fills all details and loads its accepted products below.
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#7f1d1d', cursor: 'pointer', background: '#fff', padding: '5px 10px', borderRadius: 8, border: '1px solid #fecaca' }}>
                    <input
                      type="checkbox"
                      checked={includeCompletedRequests}
                      onChange={e => setIncludeCompletedRequests(e.target.checked)}
                      style={{ accentColor: '#dc2626' }}
                    />
                    Show completed HFA logsheets
                  </label>
                  <button
                    type="button"
                    onClick={() => loadKfcRequestedFranchises(includeCompletedRequests)}
                    disabled={kfcLoading}
                    className="btn btn-outline btn-sm"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#fff', borderColor: '#fca5a5', color: '#b91c1c', fontWeight: 700, fontSize: 12, padding: '6px 12px' }}
                  >
                    <RefreshCw size={13} className={kfcLoading ? 'spin' : ''} />
                    {kfcLoading ? 'Syncing...' : 'Refresh KFC HQ'}
                  </button>
                </div>
              </div>

              {kfcError && (
                <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', fontSize: 12.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <AlertCircle size={15} /> {kfcError} You can still fill details manually or click Retry.
                  </span>
                  <button
                    type="button"
                    onClick={() => loadKfcRequestedFranchises(includeCompletedRequests)}
                    style={{ background: '#dc2626', color: '#fff', border: 'none', borderRadius: 6, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Live Franchise Search Combobox */}
              <div ref={franchiseSearchRef} style={{ position: 'relative' }}>
                <div style={{ position: 'relative' }}>
                  <Search size={16} style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: selectedFranchise ? '#dc2626' : '#64748b' }} />
                  <input
                    type="text"
                    className="form-control"
                    value={franchiseSearchQuery}
                    onFocus={() => setShowFranchiseSuggestions(true)}
                    onChange={e => {
                      const val = e.target.value;
                      setFranchiseSearchQuery(val);
                      if (selectedFranchise && val.trim().toLowerCase() !== selectedFranchise.franchiseName.toLowerCase()) {
                        setSelectedFranchiseKey('');
                      }
                      setShowFranchiseSuggestions(true);
                    }}
                    placeholder={kfcLoading ? 'Loading franchises with product requests from KFC HQ...' : 'Type franchise name, product name, product code, or contact to search...'}
                    style={{
                      paddingLeft: 38,
                      paddingRight: franchiseSearchQuery ? 36 : 14,
                      height: 46,
                      fontSize: 14,
                      fontWeight: 700,
                      background: '#fff',
                      borderWidth: 1.5,
                      borderColor: selectedFranchise ? '#dc2626' : '#cbd5e1',
                      borderRadius: 10
                    }}
                  />
                  {franchiseSearchQuery && (
                    <button
                      type="button"
                      onClick={handleClearFranchiseSelection}
                      title="Clear selection"
                      style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 4 }}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>

                {/* Floating Franchise Suggestions Dropdown */}
                {showFranchiseSuggestions && (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 6px)',
                      left: 0,
                      right: 0,
                      zIndex: 70,
                      background: '#ffffff',
                      borderRadius: 12,
                      border: '1.5px solid #dc2626',
                      boxShadow: '0 14px 30px -5px rgba(0,0,0,0.18)',
                      maxHeight: 300,
                      overflowY: 'auto'
                    }}
                  >
                    {kfcLoading && requestedFranchises.length === 0 ? (
                      <div style={{ padding: '16px', textAlign: 'center', fontSize: 13, color: '#64748b' }}>
                        Fetching franchises with product requests from KFC HQ...
                      </div>
                    ) : filteredFranchises.length > 0 ? (
                      filteredFranchises.map(fran => {
                        const isSel = selectedFranchiseKey === fran.franchiseKey;
                        const previewProds = (fran.products || []).slice(0, 3).map(p => p.productName).join(', ');
                        return (
                          <div
                            key={fran.franchiseKey}
                            onMouseDown={e => {
                              e.preventDefault();
                              handleSelectFranchise(fran);
                            }}
                            style={{
                              padding: '12px 16px',
                              cursor: 'pointer',
                              borderBottom: '1px solid #f1f5f9',
                              background: isSel ? '#fef2f2' : '#ffffff',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12
                            }}
                            onMouseEnter={e => { e.currentTarget.style.background = '#fef2f2'; }}
                            onMouseLeave={e => { e.currentTarget.style.background = isSel ? '#fef2f2' : '#ffffff'; }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <Building2 size={14} style={{ color: '#dc2626', flexShrink: 0 }} />
                                <span style={{ fontSize: 14, fontWeight: 800, color: '#0f172a' }}>
                                  {fran.franchiseName}
                                </span>
                              </div>
                              <div style={{ fontSize: 12, color: '#475569', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {[fran.contactPerson, fran.contactEmail, fran.companyAddress].filter(Boolean).join(' • ') || 'Contact & address editable below'}
                              </div>
                              {previewProds && (
                                <div style={{ fontSize: 11.5, color: '#b91c1c', fontWeight: 600, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  Accepted Products: {previewProds}{fran.totalProducts > 3 ? ` +${fran.totalProducts - 3} more` : ''}
                                </div>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                              <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 9px', borderRadius: 20, background: fran.pendingCount > 0 ? '#fef2f2' : '#f1f5f9', color: fran.pendingCount > 0 ? '#dc2626' : '#475569', border: `1px solid ${fran.pendingCount > 0 ? '#fecaca' : '#cbd5e1'}` }}>
                                {fran.totalProducts} {fran.totalProducts === 1 ? 'Product' : 'Products'}
                              </span>
                              {isSel && <Check size={16} color="#dc2626" strokeWidth={3} />}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div style={{ padding: '16px', fontSize: 13, color: '#64748b', textAlign: 'center' }}>
                        {requestedFranchises.length === 0
                          ? 'No accepted product requests from KFC HQ right now. Accept a requested product in KFC Admin first, or enable "Show completed HFA logsheets".'
                          : `No franchise with accepted KFC products matches "${franchiseSearchQuery}".`}
                      </div>
                    )}
                    <div
                      onMouseDown={e => {
                        e.preventDefault();
                        setShowFranchiseSuggestions(false);
                      }}
                      style={{
                        padding: '7px 14px',
                        background: '#f8fafc',
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: '#64748b',
                        textAlign: 'right',
                        borderTop: '1px solid #e2e8f0',
                        cursor: 'pointer'
                      }}
                    >
                      Close ✕
                    </div>
                  </div>
                )}
              </div>

              {/* Selected Franchise Feedback Banner */}
              {autoFilledNotice && (
                <div style={{ marginTop: 12, padding: '10px 14px', borderRadius: 10, background: autoFilledNotice.missingFields.length > 0 ? '#fffbeb' : '#f0fdf4', border: `1px solid ${autoFilledNotice.missingFields.length > 0 ? '#fde68a' : '#bbf7d0'}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ fontSize: 12.5, color: autoFilledNotice.missingFields.length > 0 ? '#92400e' : '#166534', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle2 size={15} />
                    <span>
                      Auto-filled details for <strong>{autoFilledNotice.franchiseName}</strong> ({autoFilledNotice.loadedCount} requested {autoFilledNotice.loadedCount === 1 ? 'product' : 'products'} selected).
                      {autoFilledNotice.missingFields.length > 0 && ` Missing on KFC request: please fill ${autoFilledNotice.missingFields.join(', ')}.`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearFranchiseSelection}
                    style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: 12, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            <div style={{ borderBottom: '1px solid #f1f5f9', paddingBottom: 14 }}>
              <h3 style={{ fontSize: 16, fontWeight: 800, color: '#0f172a', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Building size={18} style={{ color: '#dc2626' }} />
                Enter KFC Logsheet Details
              </h3>
              <p style={{ fontSize: 13, color: '#64748b', margin: 0 }}>
                Review auto-filled company, contact, and product details below before submitting.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20 }}>
              
              {/* 1. Company Name */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label className="form-label" style={{ fontWeight: 700, fontSize: 13, margin: 0, display: 'block' }}>
                    Company Name <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  {selectedFranchise && (
                    <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 700 }}>
                      Auto-filled · Editable
                    </span>
                  )}
                </div>
                <input
                  required
                  type="text"
                  className="form-control"
                  placeholder="e.g. Kentucky Fried Chicken (KFC UK) / Franchise Entity"
                  value={form.company_name}
                  onChange={e => setForm({ ...form, company_name: e.target.value })}
                  style={{ height: 44, fontSize: 14, fontWeight: 600 }}
                />
              </div>

              {/* 2. Contact Person */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Contact Person <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <User size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    required
                    type="text"
                    className="form-control"
                    placeholder="Full name of representative"
                    value={form.contact_person}
                    onChange={e => setForm({ ...form, contact_person: e.target.value })}
                    style={{ paddingLeft: 36, height: 44, fontSize: 13.5, fontWeight: 500 }}
                  />
                </div>
              </div>

              {/* 3. Email */}
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Contact Email <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Mail size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    required
                    type="email"
                    className="form-control"
                    placeholder="representative@kfc.co.uk"
                    value={form.contact_email}
                    onChange={e => setForm({ ...form, contact_email: e.target.value })}
                    style={{ paddingLeft: 36, height: 44, fontSize: 13.5, fontWeight: 500 }}
                  />
                </div>
              </div>

              {/* 4. Company Address */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Company Address <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <textarea
                  required
                  rows={2}
                  className="form-control"
                  placeholder="Registered head office / legal business address"
                  value={form.company_address}
                  onChange={e => setForm({ ...form, company_address: e.target.value })}
                  style={{ fontSize: 13.5, fontWeight: 500, lineHeight: 1.5, resize: 'vertical' }}
                />
              </div>

              {/* 5. Manufacturing Address (Optional) */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Manufacturing Address <span style={{ fontSize: 12, fontWeight: 500, color: '#64748b' }}>(Optional / Not compulsory)</span>
                </label>
                <textarea
                  rows={2}
                  className="form-control"
                  placeholder="Production facility or manufacturing site address (Leave blank if not applicable)"
                  value={form.manufacturing_address}
                  onChange={e => setForm({ ...form, manufacturing_address: e.target.value })}
                  style={{ fontSize: 13.5, fontWeight: 500, lineHeight: 1.5, resize: 'vertical' }}
                />
              </div>

              {/* ── Requested Products Picker (Products requested from KFC HQ Portal) ── */}
              <div style={{ gridColumn: '1 / -1', background: '#ffffff', border: '1.5px solid #fca5a5', borderRadius: 12, padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                  <div>
                    <label style={{ fontWeight: 800, fontSize: 14, color: '#7f1d1d', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Layers size={17} style={{ color: '#dc2626' }} />
                      Pick Accepted Products from KFC HQ
                      {selectedFranchise && (
                        <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#fee2e2', color: '#991b1b' }}>
                          {selectedFranchise.franchiseName}
                        </span>
                      )}
                    </label>
                    <p style={{ fontSize: 12, color: '#64748b', margin: '3px 0 0' }}>
                      {selectedFranchise
                        ? 'Check or uncheck accepted products below to populate Products for Evaluation.'
                        : 'Select any accepted product from KFC HQ to automatically fill its franchise details and add it below.'}
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {selectedFranchise && (
                      <>
                        <button
                          type="button"
                          onClick={handleSelectAllPicked}
                          className="btn btn-outline btn-sm"
                          style={{ fontSize: 11.5, fontWeight: 700, padding: '5px 10px', borderColor: '#cbd5e1', color: '#0f172a', background: '#f8fafc' }}
                        >
                          Select All ({selectedFranchise.products?.length || 0})
                        </button>
                        <button
                          type="button"
                          onClick={handleClearPicked}
                          className="btn btn-ghost btn-sm"
                          style={{ fontSize: 11.5, fontWeight: 700, padding: '5px 10px', color: '#64748b' }}
                        >
                          Clear ({pickedRequestIds.length})
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Filter bar inside picker when multiple products exist */}
                {(selectedFranchise ? (selectedFranchise.products?.length || 0) > 1 : allRequestedProductCards.length > 0) && (
                  <div style={{ position: 'relative', marginBottom: 12 }}>
                    <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                    <input
                      type="text"
                      className="form-control"
                      value={productPickerSearch}
                      onChange={e => setProductPickerSearch(e.target.value)}
                      placeholder={selectedFranchise ? 'Filter requested products for this franchise...' : 'Search KFC HQ requested products by product name, franchise, supplier, or code...'}
                      style={{ paddingLeft: 34, height: 36, fontSize: 12.5, background: '#f8fafc' }}
                    />
                  </div>
                )}

                {kfcLoading && visiblePickerProducts.length === 0 ? (
                  <div style={{ padding: '18px', textAlign: 'center', fontSize: 12.5, color: '#64748b', background: '#f8fafc', borderRadius: 8 }}>
                    Loading requested products from KFC HQ...
                  </div>
                ) : visiblePickerProducts.length === 0 ? (
                  <div style={{ padding: '16px', textAlign: 'center', fontSize: 12.5, color: '#64748b', background: '#f8fafc', borderRadius: 8, border: '1px dashed #cbd5e1' }}>
                    {selectedFranchise
                      ? 'No matching accepted products under this franchise filter.'
                      : 'No accepted products from KFC HQ available yet. Accept a product request in KFC Admin first, or add products manually below.'}
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 10, maxHeight: 290, overflowY: 'auto', paddingRight: 2 }}>
                    {visiblePickerProducts.map(item => {
                      const isPicked = pickedRequestIds.includes(String(item.requestId));
                      const hasExistingLog = Boolean(item.hfaLogsheetRef);
                      return (
                        <button
                          key={item.requestId}
                          type="button"
                          onClick={() => handleTogglePickedProduct(item)}
                          style={{
                            textAlign: 'left',
                            padding: '12px 14px',
                            borderRadius: 10,
                            border: `1.5px solid ${isPicked ? '#dc2626' : '#e2e8f0'}`,
                            background: isPicked ? '#fef2f2' : '#f8fafc',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            transition: 'all 0.15s ease'
                          }}
                        >
                          <div style={{ marginTop: 2, color: isPicked ? '#dc2626' : '#94a3b8', flexShrink: 0 }}>
                            {isPicked ? <CheckSquare size={17} /> : <Square size={17} />}
                          </div>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                              <span style={{ fontSize: 13.5, fontWeight: 800, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.productName}
                              </span>
                              {item.productCategory && (
                                <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 20, background: '#fff', border: '1px solid #cbd5e1', color: '#334155', flexShrink: 0 }}>
                                  {item.productCategory}
                                </span>
                              )}
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4, fontSize: 11.5, color: '#475569' }}>
                              {!selectedFranchise && item._franchise?.franchiseName && (
                                <span style={{ fontWeight: 700, color: '#991b1b' }}>
                                  {item._franchise.franchiseName}
                                </span>
                              )}
                              {item.productCode && (
                                <code style={{ background: '#e2e8f0', padding: '1px 6px', borderRadius: 4, fontSize: 11, fontWeight: 700, color: '#0f172a' }}>
                                  {item.productCode}
                                </code>
                              )}
                              {item.supplier && (
                                <span>Supplier: <strong>{item.supplier}</strong></span>
                              )}
                            </div>

                            {(item.manufacturer || item.siteEcCode) && (
                              <div style={{ fontSize: 11, color: '#64748b', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {[item.manufacturer && `Mfg: ${item.manufacturer}`, item.siteEcCode && `EC: ${item.siteEcCode}`].filter(Boolean).join(' • ')}
                              </div>
                            )}

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 5 }}>
                              <span style={{ fontSize: 10.5, fontWeight: 700, color: item.isCompleted ? '#15803d' : (hasExistingLog ? '#1d4ed8' : '#15803d') }}>
                                {item.isCompleted
                                  ? `✓ Logsheet Completed${item.hfaLogsheetRef ? ` (${item.hfaLogsheetRef})` : ''}`
                                  : hasExistingLog
                                  ? `✓ Accepted • Logsheet ${item.hfaLogsheetRef} (${item.hfaLogsheetStatus || 'In Progress'})`
                                  : `✓ ${item.status || 'Accepted'}`}
                              </span>
                              {item.date && (
                                <span style={{ fontSize: 10.5, color: '#94a3b8' }}>{item.date}</span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Products Section (Multiple products allowed, code is optional) */}
              <div style={{ gridColumn: '1 / -1', background: '#f8fafc', border: '1.5px solid #e2e8f0', borderRadius: 12, padding: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                  <div>
                    <label style={{ fontWeight: 800, fontSize: 14, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Package size={17} style={{ color: '#dc2626' }} />
                      Products for Evaluation <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>
                      Add one or more KFC products covered by this logsheet. Product Code is optional.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddProduct}
                    className="btn btn-outline btn-sm"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      color: '#dc2626',
                      borderColor: '#fca5a5',
                      background: '#fff',
                      fontWeight: 700,
                      fontSize: 12.5,
                      padding: '6px 14px',
                      borderRadius: 8
                    }}
                  >
                    <Plus size={15} /> Add Another Product
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {(form.products || []).map((prod, idx) => (
                    <div
                      key={idx}
                      style={{
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: 8,
                        padding: '14px 16px',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.02)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 800, color: '#dc2626', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Product #{idx + 1}
                          </span>
                          {prod.kfc_request_id && (
                            <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#fef2f2', color: '#991b1b', border: '1px solid #fecaca' }}>
                              From KFC HQ Request
                            </span>
                          )}
                        </div>
                        {((form.products || []).length > 1 || prod.kfc_request_id) && (
                          <button
                            type="button"
                            onClick={() => handleRemoveProduct(idx)}
                            style={{
                              background: 'none',
                              border: 'none',
                              color: '#ef4444',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: 12,
                              fontWeight: 600,
                              padding: '2px 6px',
                              borderRadius: 4
                            }}
                            title="Remove this product"
                          >
                            <Trash2 size={14} /> Remove
                          </button>
                        )}
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 2fr) minmax(180px, 1fr)', gap: 14 }}>
                        <div>
                          <label style={{ fontSize: 12, fontWeight: 700, color: '#334155', display: 'block', marginBottom: 4 }}>
                            Product Name <span style={{ color: '#dc2626' }}>*</span>
                          </label>
                          <div style={{ position: 'relative' }}>
                            <Package size={15} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                            <input
                              required
                              type="text"
                              className="form-control"
                              placeholder="e.g. KFC Seasoned Halal Chicken Fillets"
                              value={prod.name}
                              onChange={e => handleProductChange(idx, 'name', e.target.value)}
                              style={{ paddingLeft: 36, height: 42, fontSize: 13.5, fontWeight: 600 }}
                            />
                          </div>
                        </div>

                        <div>
                          <label style={{ fontSize: 12, fontWeight: 700, color: '#334155', display: 'block', marginBottom: 4 }}>
                            Product Code <span style={{ fontSize: 11, fontWeight: 500, color: '#64748b' }}>(Optional)</span>
                          </label>
                          <input
                            type="text"
                            className="form-control"
                            placeholder="e.g. KFC-PRD-01 (optional)"
                            value={prod.code}
                            onChange={e => handleProductChange(idx, 'code', e.target.value)}
                            style={{ height: 42, fontSize: 13.5, fontWeight: 500 }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-start' }}>
                  <button
                    type="button"
                    onClick={handleAddProduct}
                    className="btn btn-ghost btn-sm"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      color: '#b91c1c',
                      fontWeight: 700,
                      fontSize: 12.5,
                      padding: '6px 12px'
                    }}
                  >
                    <Plus size={14} /> + Add Another Product
                  </button>
                </div>
              </div>

              {/* 8. Comment / Remark */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Comment / Remark (Reason for Decision)
                </label>
                <textarea
                  rows={3}
                  className="form-control"
                  placeholder="Enter remarks, audit evaluation notes, or Shariah observations for the committee..."
                  value={form.remark}
                  onChange={e => setForm({ ...form, remark: e.target.value })}
                  style={{ fontSize: 13.5, fontWeight: 500, lineHeight: 1.5, resize: 'vertical' }}
                />
              </div>

              {/* File Attachment Upload */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label" style={{ fontWeight: 700, fontSize: 13, marginBottom: 6, display: 'block' }}>
                  Upload Supporting Documents / Audit Reports <span style={{ fontSize: 12, fontWeight: 500, color: '#64748b' }}>(Optional)</span>
                </label>
                <div style={{
                  border: '2px dashed #cbd5e1',
                  borderRadius: 10,
                  padding: 20,
                  textAlign: 'center',
                  background: '#f8fafc',
                  cursor: 'pointer'
                }}>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                    onChange={handleFileChange}
                    style={{ display: 'none' }}
                    id="kfc-file-upload"
                  />
                  <label htmlFor="kfc-file-upload" style={{ cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, margin: 0 }}>
                    <UploadCloud size={24} style={{ color: '#dc2626' }} />
                    <span style={{ fontSize: 13, fontWeight: 600, color: '#0f172a' }}>
                      {uploadingReport ? 'Uploading...' : 'Click to upload audit report or certificate attachment'}
                    </span>
                    <span style={{ fontSize: 11.5, color: '#64748b' }}>PDF, DOC, Images up to 15MB</span>
                  </label>
                </div>

                {form.document_urls && form.document_urls.length > 0 && (
                  <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {form.document_urls.map((doc, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          background: '#fff',
                          border: '1px solid #cbd5e1',
                          padding: '6px 12px',
                          borderRadius: 6,
                          fontSize: 12
                        }}
                      >
                        <FileText size={14} style={{ color: '#dc2626' }} />
                        <span style={{ fontWeight: 600 }}>{doc.name || `Document ${idx + 1}`}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveDocument(idx)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: '#94a3b8' }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>

            {/* Confirmation Checkbox */}
            <div style={{ background: '#fef2f2', border: '1.5px solid #fecaca', borderRadius: 10, padding: '16px 20px', marginTop: 10 }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', margin: 0 }}>
                <input
                  type="checkbox"
                  checked={form.confirmed}
                  onChange={e => setForm({ ...form, confirmed: e.target.checked })}
                  style={{ width: 18, height: 18, accentColor: '#dc2626', marginTop: 2 }}
                />
                <span style={{ fontSize: 13, color: '#991b1b', lineHeight: 1.5, fontWeight: 600 }}>
                  I confirm that all product specifications, manufacturing parameters, and company details provided for this KFC Logsheet have been verified and are ready for Shariah and Technical Committee review.
                </span>
              </label>
            </div>

            {/* Submit Button */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, marginTop: 10 }}>
              <button
                type="button"
                onClick={() => isRedoing ? setIsRedoing(false) : navigate(-1)}
                className="btn btn-ghost"
                style={{ border: '1px solid #cbd5e1' }}
              >
                {isRedoing ? 'Cancel Redo' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn btn-primary"
                style={{
                  background: isRedoing ? '#b45309' : 'linear-gradient(135deg, #b91c1c, #dc2626)',
                  borderColor: isRedoing ? '#b45309' : '#b91c1c',
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: 14,
                  padding: '12px 30px',
                  borderRadius: 10,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
                }}
              >
                {submitting ? (
                  <>
                    <span className="spinner-white" /> {isRedoing ? 'Saving & Updating Logsheet...' : 'Creating KFC Logsheet...'}
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} /> {isRedoing ? 'Save & Update KFC Logsheet' : 'Create KFC Logsheet'}
                  </>
                )}
              </button>
            </div>

          </form>
        )}

      </div>

      {/* Digital Signing Modal */}
      {showSignModal && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(3px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: 20
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: 14,
            maxWidth: 500,
            width: '100%',
            overflow: 'hidden',
            boxShadow: '0 20px 25px -5px rgba(0,0,0,0.2)',
            border: '1px solid #e2e8f0'
          }}>
            <div style={{
              background: '#b91c1c',
              color: '#ffffff',
              padding: '16px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#fff', display: 'flex', alignItems: 'center', gap: 8 }}>
                <PenTool size={16} /> Apply Committee Signature
              </h3>
              <button
                type="button"
                onClick={() => setShowSignModal(false)}
                style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0 }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 6 }}>
                  Select Signatory Role <span style={{ color: '#dc2626' }}>*</span>
                </label>
                <select
                  value={sigRole}
                  onChange={e => setSigRole(e.target.value)}
                  className="form-control"
                  style={{ fontWeight: 600, height: 42 }}
                >
                  <option value="">-- Choose Role --</option>
                  <option value="Mufti">Mufti / Shariah Signatory</option>
                  <option value="Ceo">CEO / Executive Signatory</option>
                  <option value="Manager">Manager / Technical Signatory</option>
                  <option value="Mufti2">Mufti 2 / Secondary Shariah</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 6 }}>
                  Authenticated Digital Signature
                </label>
                {userSignature ? (
                  <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, display: 'flex', alignItems: 'center', gap: 14 }}>
                    <div style={{ width: 100, height: 46, background: '#fff', border: '1px solid #e2e8f0', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <img src={getPdfUrl(userSignature.signature_url)} alt="Signature" style={{ maxHeight: 38, maxWidth: '90%', objectFit: 'contain' }} />
                    </div>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a' }}>{userSignature.name || currentUser?.full_name}</div>
                      <div style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>Signature Verified</div>
                    </div>
                  </div>
                ) : (
                  <div style={{ padding: 12, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontSize: 12 }}>
                    No signature registered on this account. Please upload in Signatures tab.
                  </div>
                )}
              </div>

              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 6 }}>
                  Signatory Remarks (Optional)
                </label>
                <textarea
                  rows={2}
                  className="form-control"
                  placeholder="Optional endorsement note..."
                  value={sigComment}
                  onChange={e => setSigComment(e.target.value)}
                  style={{ fontSize: 12.5 }}
                />
              </div>

              <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={modalConfirmed}
                    onChange={e => setModalConfirmed(e.target.checked)}
                    style={{ marginTop: 2, accentColor: '#b91c1c' }}
                  />
                  <span style={{ fontSize: 12, color: '#334155', lineHeight: 1.4 }}>
                    I confirm my digital signature is legally binding and certifies compliance with HFA KFC Halal standards.
                  </span>
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowSignModal(false)}
                  className="btn btn-ghost btn-sm"
                  style={{ border: '1px solid #cbd5e1' }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplySignature}
                  disabled={isSigning || !modalConfirmed || !sigRole || !userSignature}
                  className="btn btn-primary btn-sm"
                  style={{
                    background: '#b91c1c',
                    borderColor: '#b91c1c',
                    fontWeight: 700,
                    padding: '8px 18px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6
                  }}
                >
                  {isSigning ? <span className="spinner-white" /> : <Check size={14} />} Apply Signature
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
