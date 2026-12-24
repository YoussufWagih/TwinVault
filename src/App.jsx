import { blankInvoice } from './lib/invoiceDraft.js';
import { createDocumentUpload, finishDocumentUpload } from './lib/documentUpload.js';
import { matchesBilingualQuery, matchesLoadedInvoiceQuery } from './lib/search.js';
import { editInvoiceDraft } from './lib/invoiceEdit.js';
import WorkspaceTeam from './components/WorkspaceTeam';
import ReadOnlyWorkspace from './components/ReadOnlyWorkspace';
import PublicCompanyContact from './components/PublicCompanyContact';
import { lineAmount, lineTotal, spendByCurrency, localDate, summarizeInvoiceMaterials, INVOICE_MATERIAL_LIMIT } from '../shared/invoice.js';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { isSupabaseConfigured, supabaseAuth, createUserStorageClient } from './lib/supabase';
import { apiRequest } from './lib/api';
import InventoryWorkspace from './components/InventoryWorkspace';
import {
  ShieldCheck,
  Search,
  FileText,
  Upload,
  Lock,
  Globe,
  CheckCircle2,
  X,
  Building2,
  Factory,
  DollarSign,
  Eye,
  Download,
  Briefcase,
  ArrowRightLeft,
  Filter,
  GraduationCap,
  Award,
  Layers,
  Moon,
  Sun,
  LogOut,
  Loader2
} from 'lucide-react';

// ============================================================================
// 2. PUBLIC INDEX DEMO DATASET
// ============================================================================

const invoiceOcrEnabled = import.meta.env.VITE_ENABLE_INVOICE_OCR === 'true';

const INITIAL_PUBLIC_FIRMS = [
  {
    id: 'PUB-01',
    publicationStatus: 'sample',
    firmName: 'Delta Nile Apparel OEM',
    location: 'Cairo, Egypt',
    industry: 'Textiles & Apparel',
    materials: ['100% GOTS Organic Combed Cotton', 'Egyptian Long-Staple Cotton'],
    monthlyCapacity: '45,000 yds / mo',
    certifications: ['GOTS', 'OEKO-TEX'],
    openInternships: ['Supply Chain QA Intern', 'Textile Sourcing Trainee'],
    verifiedDate: '2026-11-14',
    arabicKeywords: 'قطن عضوي ملابس القاهرة'
  },
  {
    id: 'PUB-02',
    publicationStatus: 'sample',
    firmName: 'Mediterranean Looms Ltd.',
    location: 'Alexandria, Egypt',
    industry: 'Textiles & Apparel',
    materials: ['Recycled Polyester & Bamboo Blend', 'Eco-Viscose'],
    monthlyCapacity: '60,000 yds / mo',
    certifications: ['OEKO-TEX', 'ISO 9001'],
    openInternships: ['ESG Compliance Intern'],
    verifiedDate: '2026-10-28',
    arabicKeywords: 'خيزران بوليستر معاد تدويره منسوجات'
  },
  {
    id: 'PUB-03',
    publicationStatus: 'sample',
    firmName: 'Pharos Pack & Print',
    location: 'Alexandria, Egypt',
    industry: 'Sustainable Packaging',
    materials: ['FSC Recycled Rigid Packaging', 'Biodegradable Mailers'],
    monthlyCapacity: '250,000 units / mo',
    certifications: ['ISO 9001', 'FSC'],
    openInternships: ['Packaging Design Intern'],
    verifiedDate: '2025-06-05',
    arabicKeywords: 'تغليف معاد تدويره'
  }
];

// ============================================================================
// 3. MAIN APPLICATION COMPONENT
// ============================================================================

function DraftSourceImage({ file, label }) {
  const loadLocalPhoto = React.useCallback(image => {
    const url = URL.createObjectURL(file);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <details className="rounded-lg border border-slate-700 p-3">
    <summary className="cursor-pointer text-sm font-semibold text-slate-200">{label}</summary>
    <img ref={loadLocalPhoto} alt={file.name} className="mt-3 w-full rounded-lg" />
  </details>;
}

function toInvoiceRecord(row) {
  const date = row.invoice_date || ''; // Never present the record creation date as the invoice date.
  return {
    id: row.invoice_number || row.id,
    dbId: row.id,
    organizationId: row.organization_id,
    updatedAt: row.updated_at,
    date,
    year: date ? date.slice(0, 4) : '',
    buyer: row.buyer_name || '',
    factory: row.factory_name || '',
    factoryRegion: row.factory_region || '',
    material: row.material || '',
    sku: row.sku || '',
    unitCost: row.unit_cost == null ? null : Number(row.unit_cost),
    netSpend: row.net_spend == null ? null : Number(row.net_spend),
    currencyCode: row.currency_code,
    documents: row.documents || [],
    margin: row.margin_percent == null ? null : Number(row.margin_percent),
    capacity: row.capacity || '',
    tags: row.private_tags || [],
    ocrNotes: row.ocr_notes || '',
    lineItems: Array.isArray(row.line_items) ? row.line_items : [],
    firmName: row.supplier_name || '',
    firmLocation: '',
    industry: row.industry || '',
    certifications: row.certifications || [],
    internships: row.internships || [],
    // Publication persistence is not integrated yet; never infer that a
    // record is public just because it exists in the private invoice table.
    syncedToPublic: false,
  };
}

// Remount the private workspace on identity or company changes. Discard all
// drafts, previews and pending request callbacks from the previous workspace.
export default function App() {
  const [scope, setScope] = useState({ version: 0, id: '' });
  const [language, setLanguage] = useState('en');
  const selectWorkspace = React.useCallback(id => {
    setScope(previous => ({ version: previous.version + 1, id }));
  }, []);
  return <Workspace key={scope.version} initialId={scope.id} selectWorkspace={selectWorkspace}
    language={language} setLanguage={setLanguage} />;
}

function Workspace({ initialId, selectWorkspace, language, setLanguage }) {
  const [activeApp, setActiveApp] = useState('vault');
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(() => Boolean(isSupabaseConfigured && supabaseAuth));
  const [authMode, setAuthMode] = useState('signin');
  const recovering = authMode === 'forgot' || authMode === 'update';
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
    // Organization workspace state
  const [organizations, setOrganizations] = useState([]);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState('');
  const [organizationLoading, setOrganizationLoading] = useState(true);
  const [organizationBusy, setOrganizationBusy] = useState(false);
  const [organizationName, setOrganizationName] = useState('');
  const [organizationError, setOrganizationError] = useState('');
  const [organizationLoadError, setOrganizationLoadError] = useState('');
  const [organizationReloadKey, setOrganizationReloadKey] = useState(0);
  const [readOnly, setReadOnly] = useState(null);
  // A restored session can arrive one render before the membership request.
  // Do not offer to create a company until that request confirms the mode.
  const workspacePending = organizationLoading || (readOnly === null && !organizationLoadError);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabaseAuth) {
      return undefined;
    }

    let mounted = true;
    let userId = null;
    supabaseAuth.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;
      if (error) setAuthError(error.message);
      userId = data?.session?.user?.id ?? null;
      setSession(data?.session ?? null);
      setAuthLoading(false);
    });

    const { data: authListener } = supabaseAuth.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      if (_event === 'SIGNED_OUT' || (userId && nextSession?.user?.id !== userId)) {
        selectWorkspace('');
        return;
      }
      if (_event === 'PASSWORD_RECOVERY') {
        setAuthMode('update');
        setAuthPassword('');
        setActiveApp('vault');
      }
      userId = nextSession?.user?.id ?? null;
      setSession(nextSession);
      setAuthError('');
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, [selectWorkspace]);

  useEffect(() => {
  let cancelled = false;

  const loadOrganizations = async () => {
    if (!session?.access_token) {
      setReadOnly(null);
      setOrganizations([]);
      setSelectedOrganizationId('');
      setOrganizationLoading(false);
      setOrganizationLoadError('');
      setOrganizationError('');
      return;
    }

    setOrganizationLoading(true);
    setOrganizationLoadError('');

    try {
      const result = await apiRequest('/api/v1/organizations', {
        accessToken: session.access_token,
      });

      if (cancelled) return;

      const memberships = result.organizations || [];
      setReadOnly(result.readOnly === true);
      setOrganizations(memberships);

      setSelectedOrganizationId((current) => {
        const stillAvailable = memberships.some(
          (membership) => membership.organizations?.id === (current || initialId)
        );

        return stillAvailable
          ? current || initialId
          : memberships[0]?.organizations?.id || '';
      });
    } catch (error) {
      if (!cancelled) {
        setOrganizationLoadError(error.message || 'Could not load organizations.');
      }
    } finally {
      if (!cancelled) setOrganizationLoading(false);
    }
  };

  loadOrganizations();

  return () => {
    cancelled = true;
  };
}, [session?.access_token, organizationReloadKey, initialId]);

  const handleAuthSubmit = async (event) => {
    event.preventDefault();
    if (!supabaseAuth) return;
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');

    try {
      if (authMode === 'forgot') {
        const { error } = await supabaseAuth.auth.resetPasswordForEmail(authEmail.trim(), {
          redirectTo: window.location.origin + '/',
        });
        if (error) throw error;
        setAuthNotice(t('If the account exists, check your email for a reset link.', 'إذا كان الحساب موجوداً، راجع بريدك للحصول على رابط إعادة التعيين.'));
        setAuthMode('signin');
      } else if (authMode === 'update') {
        const { error } = await supabaseAuth.auth.updateUser({ password: authPassword });
        if (error) throw error;
        setAuthPassword('');
        setAuthMode('signin');
      } else if (authMode === 'signup') {
        const { data, error } = await supabaseAuth.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: { emailRedirectTo: window.location.origin + '/' },
        });
        if (error) throw error;
        if (data.session) {
          setSession(data.session);
        } else {
          // Supabase can return the same no-session response for an existing account.
          setAuthNotice(t(
            'If you’re new to TwinVault, check your email for a confirmation link. If you already have an account, sign in or reset your password.',
            'إذا كنت تستخدم TwinVault لأول مرة، فتحقق من بريدك الإلكتروني بحثًا عن رابط التأكيد. إذا كان لديك حساب بالفعل، فسجّل الدخول أو أعد تعيين كلمة المرور.',
          ));
          setAuthMode('signin');
        }
      } else {
        const { data, error } = await supabaseAuth.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) throw error;
        setSession(data.session);
      }
    } catch (error) {
      setAuthError(error.message || (isArabic ? 'تعذر تسجيل الدخول.' : 'Authentication failed.'));
    } finally {
      setAuthPassword('');
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabaseAuth) return;
    const { error } = await supabaseAuth.auth.signOut();
    if (error) setAuthError(error.message);
    else {
      setSession(null);
      setAuthMode('signin');
      setAuthPassword('');
      setAuthError('');
      setAuthNotice('');
      setShowInvoiceForm(false);
      setInvoiceEditTarget(null);
      setInvoiceDeleteTarget(null);
      setInvoiceForm(blankInvoice());
      setPrivateRecords([]);
      setSelectedRecord(null);
      setInvoiceReceipt(null);
      setDraftSource(null);
      setActiveApp('vault');
    }
  };
    const handleCreateOrganization = async (event) => {
    event.preventDefault();

    if (!session?.access_token || !organizationName.trim()) return;

    setOrganizationBusy(true);
    setOrganizationLoadError('');
setOrganizationError('');

    try {
      const result = await apiRequest('/api/v1/organizations', {
        accessToken: session.access_token,
        method: 'POST',
        body: { name: organizationName.trim() },
      });

      const refreshed = await apiRequest('/api/v1/organizations', {
        accessToken: session.access_token,
      });

      const memberships = refreshed.organizations || [];

      setOrganizations(memberships);
      setSelectedOrganizationId(result.organizationId);
      setOrganizationName('');
    } catch (error) {
      setOrganizationError(
        error.message || 'Could not create your organization.'
      );
    } finally {
      setOrganizationBusy(false);
    }
  };

  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      const savedTheme = window.localStorage.getItem('twinvault-theme');
      return savedTheme ? savedTheme === 'dark' : true;
    } catch { return true; }
  });
  const toggleDarkMode = () => {
    setIsDarkMode((current) => {
      const next = !current;
      try { window.localStorage.setItem('twinvault-theme', next ? 'dark' : 'light'); } catch { /* Storage may be unavailable. */ }
      return next;
    });
  };
  const isArabic = language === 'ar';
  const t = (english, arabic) => (isArabic ? arabic : english);

  // APP 1: Internal Vault State
  // Private records start empty. Demo invoices must never be presented as a signed-in
  // company's real records; the next integration step will load these through the API.
  const [privateRecords, setPrivateRecords] = useState([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceLoadError, setInvoiceLoadError] = useState('');
  const [invoiceReloadKey, setInvoiceReloadKey] = useState(0);
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultFilter, setVaultFilter] = useState('all');
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [invoiceReceipt, setInvoiceReceipt] = useState(null);
  const [invoiceOpening, setInvoiceOpening] = useState(false);
  const [invoiceOpenError, setInvoiceOpenError] = useState(null);
  const [draftSource, setDraftSource] = useState(null);
  const privateViewKey = JSON.stringify([session?.user?.id, selectedOrganizationId]);
  const currentReceipt = invoiceReceipt?.scope === privateViewKey ? invoiceReceipt : null;
  const [syncFeedback, setSyncFeedback] = useState(null);
  const [pendingPublish, setPendingPublish] = useState(null);
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [invoiceEditTarget, setInvoiceEditTarget] = useState(null);
  const [invoiceDeleteTarget, setInvoiceDeleteTarget] = useState(null);
  const [invoiceDeleting, setInvoiceDeleting] = useState(false);
  const [invoiceDeleteError, setInvoiceDeleteError] = useState('');
  const invoiceRole = organizations.find(m => m.organizations?.id === selectedOrganizationId)?.role;
  const canEditInvoice = ['owner', 'admin', 'manager'].includes(invoiceRole);
  const canDeleteInvoice = ['owner', 'admin'].includes(invoiceRole);
  const [invoiceFormError, setInvoiceFormError] = useState('');
  const [showDocumentUpload, setShowDocumentUpload] = useState(false);
  const [documentFile, setDocumentFile] = useState(null);
  const documentFileInput = useRef(null);
  const pendingDocumentUpload = useRef(null);
  const documentUploadInFlight = useRef(false);
  const [documentUploadBusy, setDocumentUploadBusy] = useState(false);
  const [documentUploadError, setDocumentUploadError] = useState('');
  const [documents, setDocuments] = useState([]);
  const [documentLoading, setDocumentLoading] = useState(false);
  const [documentLoadError, setDocumentLoadError] = useState('');
  const [documentReloadKey, setDocumentReloadKey] = useState(0);
  const [documentDownloadError, setDocumentDownloadError] = useState('');
  const [documentOcrError, setDocumentOcrError] = useState('');
  const [ocrBusyDocumentId, setOcrBusyDocumentId] = useState(null);
  const [invoiceForm, setInvoiceForm] = useState(blankInvoice);
  const [invoiceOffset, setInvoiceOffset] = useState(0);
  const [moreInvoices, setMoreInvoices] = useState(false);
  const [confirmedInvoice, setConfirmedInvoice] = useState(null);
  const confirmed = confirmedInvoice === invoiceForm;
  const subtotal = lineTotal(invoiceForm.lineItems.map(item => ({
    ...item, amount: item.amount === '' ? lineAmount(item.quantity, item.unitPrice) : item.amount,
  })));
  const hasAdjustment = invoiceForm.lineItems.some(item => {
    const amount = lineAmount(item.quantity, item.unitPrice);
    return amount != null && item.amount !== '' && amount !== Number(item.amount);
  }) || (subtotal != null && invoiceForm.netSpend !== '' && subtotal !== Number(invoiceForm.netSpend));
  const money = (amount, code, digits = 2) => amount == null ? '—' :
    [code || t('Unspecified', 'غير محدد'), amount.toLocaleString(isArabic ? 'ar-EG' : 'en-US',
      { minimumFractionDigits: 2, maximumFractionDigits: digits })].join(' ');

  // APP 2: Public Index State
  const [publicFirms, setPublicFirms] = useState(INITIAL_PUBLIC_FIRMS);
  const [publicQuery, setPublicQuery] = useState('');
  const [industryFilter, setIndustryFilter] = useState('All');
  const [certFilter, setCertFilter] = useState('All');
  const [internshipsOnly, setInternshipsOnly] = useState(false);
  const [selectedFirm, setSelectedFirm] = useState(null);

  useEffect(() => {
    let cancelled = false;

    const loadInvoices = async () => {
      if (!session?.access_token || !selectedOrganizationId) {
        setPrivateRecords([]);
        setSelectedRecord(null);
        setInvoiceLoading(false);
        setInvoiceLoadError('');
        return;
      }

      setInvoiceLoading(true);
      setInvoiceLoadError('');
      if (invoiceOffset === 0) {
        setPrivateRecords([]);
        setMoreInvoices(false);
      }
      try {
        const result = await apiRequest(
          `/api/v1/invoices?offset=${invoiceOffset}&organizationId=${encodeURIComponent(selectedOrganizationId)}`,
          { accessToken: session.access_token }
        );

        if (cancelled) return;

        const records = (result.invoices || []).map(toInvoiceRecord);

        setPrivateRecords(previous => {
          if (!invoiceOffset) return records;
          const merged = new Map(previous.map(record => [record.dbId, record]));
          for (const record of records) merged.set(record.dbId, record);
          return [...merged.values()];
        });
        setMoreInvoices(Boolean(result.hasMore));
      } catch (error) {
        if (!cancelled) {
          setInvoiceLoadError(error.message || 'Could not load private invoices.');
        }
      } finally {
        if (!cancelled) setInvoiceLoading(false);
      }
    };

    loadInvoices();

    return () => {
      cancelled = true;
    };
  }, [session?.access_token, selectedOrganizationId, invoiceReloadKey, invoiceOffset]);

  useEffect(() => {
    let cancelled = false;

    const loadDocuments = async () => {
      if (!session?.access_token || !selectedOrganizationId || readOnly) {
        setDocuments([]);
        setDocumentLoading(false);
        setDocumentLoadError('');
        return;
      }

      setDocumentLoading(true);
      setDocumentLoadError('');
      try {
        const result = await apiRequest(
          `/api/v1/documents?organizationId=${encodeURIComponent(selectedOrganizationId)}`,
          { accessToken: session.access_token }
        );
        if (!cancelled) setDocuments(result.documents || []);
      } catch (error) {
        if (!cancelled) setDocumentLoadError(error.message || 'Could not load uploaded documents.');
      } finally {
        if (!cancelled) setDocumentLoading(false);
      }
    };

    loadDocuments();
    return () => { cancelled = true; };
  }, [session?.access_token, selectedOrganizationId, documentReloadKey, readOnly]);

  const handlePasteDocument = (event) => {
    if (documentUploadInFlight.current) return;
    const file = event.clipboardData.files[0];
    if (!file) return;
    event.preventDefault();
    if (documentFileInput.current) documentFileInput.current.value = '';
    pendingDocumentUpload.current = null;
    setDocumentFile(file);
    setDocumentUploadError('');
  };

  const handleUploadDocument = async (event) => {
    event.preventDefault();
    if (documentUploadInFlight.current || !session?.access_token || !selectedOrganizationId || !documentFile) return;

    const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];
    const maxFileSize = 25 * 1024 * 1024;
    if (!allowedTypes.includes(documentFile.type)) {
      setDocumentUploadError(t('Choose a PDF, JPG, or PNG file.', 'اختر ملف PDF أو JPG أو PNG.'));
      return;
    }
    if (documentFile.size <= 0 || documentFile.size > maxFileSize) {
      setDocumentUploadError(t('The file must be smaller than 25 MB.', 'يجب ألا يتجاوز حجم الملف 25 ميجابايت.'));
      return;
    }

    documentUploadInFlight.current = true;
    setDocumentUploadBusy(true);
    setDocumentUploadError('');
    let attempt = pendingDocumentUpload.current;
    try {
      const storageClient = createUserStorageClient(session.access_token);
      if (!storageClient) throw new Error('Secure file storage is not configured.');
      if (attempt?.file !== documentFile || attempt.userId !== session.user.id
        || attempt.organizationId !== selectedOrganizationId) {
        attempt = createDocumentUpload(documentFile, selectedOrganizationId, session.user.id, crypto.randomUUID());
        pendingDocumentUpload.current = attempt;
      }

      const bucket = storageClient.storage.from('private-invoices');
      const document = await finishDocumentUpload(attempt, {
        upload: (path, file, options) => bucket.upload(path, file, options),
        register: (body) => apiRequest('/api/v1/documents', {
          accessToken: session.access_token,
          method: 'POST',
          body,
        }),
      });

      pendingDocumentUpload.current = null;
      setDocumentFile(null);
      setShowDocumentUpload(false);
      setDocumentReloadKey((key) => key + 1);
      if (!invoiceOcrEnabled && !document.invoice_id) openManualInvoice(document.id, documentFile);
    } catch (error) {
      if (attempt?.stored) {
        setDocumentReloadKey((key) => key + 1);
        setDocumentUploadError(t(
          "We couldn't confirm the file was added. Tap Upload file again to retry without choosing the file again.",
          'لم نتمكن من تأكيد إضافة الملف. اضغط على «رفع الملف» مجددًا دون إعادة اختياره.',
        ));
      } else {
        setDocumentUploadError(error.message || t('Could not upload this document.', 'تعذر رفع هذا المستند.'));
      }
    } finally {
      documentUploadInFlight.current = false;
      setDocumentUploadBusy(false);
    }
  };

  const handleDownloadDocument = async (documentId) => {
    setDocumentDownloadError('');
    try {
      const result = await apiRequest(`/api/v1/documents/${documentId}/download`, {
        accessToken: session.access_token,
      });
      // Storage already returns this signed URL as an attachment. Starting it
      // in the current tab avoids leaving a blank popup on mobile and desktop.
      window.location.assign(result.signedUrl);
    } catch (error) {
      setDocumentDownloadError(error.message || t('Could not download this file.', 'تعذر تنزيل هذا الملف.'));
    }
  };

  const handleExtractDocument = async (documentId) => {
    if (!invoiceOcrEnabled) return;
    setOcrBusyDocumentId(documentId);
    setDocumentOcrError('');
    try {
      const result = await apiRequest(`/api/v1/documents/${documentId}/extract`, {
        accessToken: session.access_token,
        method: 'POST',
      });
      const extracted = result.extraction || {};
      const extractedLineItems = (extracted.lineItems || []).map((item) => ({
        description: item.description || '',
        descriptionConfidence: item.descriptionConfidence ?? null,
        quantity: item.quantity == null ? '' : String(item.quantity),
        unitPrice: item.unitPrice == null ? '' : String(item.unitPrice),
        amount: item.amount == null ? '' : String(item.amount),
      }));
      for (const item of extractedLineItems) {
        if (item.amount === '') item.amount = String(lineAmount(item.quantity, item.unitPrice) ?? '');
      }
      const calculatedTotal = lineTotal(extractedLineItems);
      setConfirmedInvoice(null);
      setInvoiceForm({
        sourceDocumentId: documentId,
        hasOcrSuggestions: true,
        currencyCode: String(extracted.currencyCode || '').trim().toUpperCase(),
        invoiceNumber: extracted.invoiceNumber || '',
        invoiceDate: extracted.invoiceDate || '',
        buyerName: extracted.buyerName || '',
        supplierName: extracted.supplierName || '',
        factoryName: '',
        factoryRegion: '',
        material: summarizeInvoiceMaterials(extractedLineItems, extracted.material),
        sku: '',
        // Do not copy the first product's price into a multi-product invoice header.
        unitCost: extractedLineItems.length > 1
          ? ''
          : (extracted.unitCost == null ? '' : String(extracted.unitCost)),
        netSpend: extracted.netSpend != null
          ? String(extracted.netSpend)
          : (calculatedTotal == null ? '' : String(calculatedTotal)),
        marginPercent: '',
        industry: '',
        capacity: '',
        ocrNotes: extracted.rawText || '',
        lineItems: extractedLineItems,
      });
      setInvoiceEditTarget(null);
      setInvoiceFormError('');
      setShowInvoiceForm(true);
    } catch (error) {
      const arabicOcrFallback = {
        OCR_PDF_UNREADABLE: 'تعذر التحقق من عدد صفحات ملف PDF.',
        OCR_PDF_PAGE_LIMIT: 'يدعم استخراج البيانات تلقائيًا ملفات PDF حتى صفحتين فقط.',
        OCR_IMAGE_FORMAT: 'لا يتطابق الملف المحفوظ مع تنسيق الصورة.',
        OCR_INCOMPLETE: 'تعذر التحقق من قراءة جميع الصفحات.',
      }[error.code];
      setDocumentOcrError(isArabic && arabicOcrFallback
        ? `${arabicOcrFallback} لا يزال الملف الأصلي محفوظًا. اختر إدخال يدوي لربطه بالفاتورة.`
        : (error.message || t('Could not extract this invoice.', 'تعذر استخراج بيانات هذه الفاتورة.')));
    } finally {
      setOcrBusyDocumentId(null);
    }
  };

  const openSavedInvoice = async (id) => {
    if (!session?.access_token || !selectedOrganizationId || invoiceOpening) return;
    setInvoiceOpenError(null);
    setDocumentDownloadError('');
    setInvoiceOpening(true);
    try {
      const { invoice } = await apiRequest(
        `/api/v1/invoices/${encodeURIComponent(id)}?organizationId=${encodeURIComponent(selectedOrganizationId)}`,
        { accessToken: session.access_token }
      );
      if (invoice?.id !== id || invoice?.organization_id !== selectedOrganizationId) {
        throw new Error('Invoice lookup did not return the requested record.');
      }
      setSyncFeedback(null);
      setSelectedRecord({ ...toInvoiceRecord(invoice), viewScope: privateViewKey });
    } catch {
      setInvoiceOpenError({ scope: privateViewKey });
    } finally {
      setInvoiceOpening(false);
    }
  };

  const openManualInvoice = (sourceDocumentId = null, file = null) => {
    setDraftSource(file ? { id: sourceDocumentId, file, scope: privateViewKey } : null);
    setDocumentDownloadError('');
    setInvoiceFormError('');
    setConfirmedInvoice(null);
    setInvoiceEditTarget(null);
    setInvoiceForm(blankInvoice(sourceDocumentId));
    setShowInvoiceForm(true);
  };

  const openInvoiceEdit = (record) => {
    setDraftSource(null);
    setInvoiceEditTarget(record);
    setInvoiceForm(editInvoiceDraft(record));
    setConfirmedInvoice(null);
    setInvoiceFormError('');
    setSelectedRecord(null);
    setShowInvoiceForm(true);
  };

  const handleDeleteInvoice = async () => {
    const record = invoiceDeleteTarget;
    if (!record || invoiceDeleting || !session?.access_token || !canDeleteInvoice
      || record.organizationId !== selectedOrganizationId) return;
    setInvoiceDeleting(true);
    setInvoiceDeleteError('');
    try {
      const result = await apiRequest(`/api/v1/invoices/${record.dbId}`, {
        accessToken: session.access_token,
        method: 'DELETE',
        body: { organizationId: record.organizationId, updatedAt: record.updatedAt },
      });
      if (result.deletedId !== record.dbId) throw new Error('The server did not confirm deletion.');
      setInvoiceDeleteTarget(null);
      setInvoiceReceipt(previous => previous?.id === record.dbId ? null : previous);
      setSelectedRecord(null);
      setInvoiceOffset(0);
      setInvoiceReloadKey(key => key + 1);
    } catch (error) {
      setInvoiceDeleteError(error.message || t('Could not delete this invoice.', 'تعذر حذف هذه الفاتورة.'));
    } finally {
      setInvoiceDeleting(false);
    }
  };

  const handleSaveInvoice = async (event) => {
    event.preventDefault();
    if (!session?.access_token || !selectedOrganizationId || invoiceSaving
      || (invoiceEditTarget && (!canEditInvoice || invoiceEditTarget.organizationId !== selectedOrganizationId))) return;

    setInvoiceSaving(true);
    setInvoiceFormError('');
    try {
      const numericValue = (value) => {
        const normalized = String(value ?? '').trim();
        return normalized === '' ? null : Number(normalized);
      };
      const result = await apiRequest(invoiceEditTarget ? `/api/v1/invoices/${invoiceEditTarget.dbId}` : '/api/v1/invoices', {
        accessToken: session.access_token,
        method: invoiceEditTarget ? 'PATCH' : 'POST',
        body: {
          organizationId: selectedOrganizationId,
          currencyCode: invoiceForm.currencyCode.trim().toUpperCase() || null,
          ...(invoiceEditTarget ? { updatedAt: invoiceEditTarget.updatedAt } : { sourceDocumentId: invoiceForm.sourceDocumentId }),
          confirmAdjustedTotal: hasAdjustment && confirmed,
          invoiceNumber: invoiceForm.invoiceNumber.trim(),
          invoiceDate: invoiceForm.invoiceDate || null,
          buyerName: invoiceForm.buyerName.trim() || null,
          supplierName: invoiceForm.supplierName.trim() || null,
          factoryName: invoiceForm.factoryName.trim() || null,
          factoryRegion: invoiceForm.factoryRegion.trim() || null,
          material: invoiceForm.material.trim() || null,
          sku: invoiceForm.sku.trim() || null,
          unitCost: numericValue(invoiceForm.unitCost),
          netSpend: numericValue(invoiceForm.netSpend),
          marginPercent: numericValue(invoiceForm.marginPercent),
          industry: invoiceForm.industry.trim() || null,
          capacity: invoiceForm.capacity.trim() || null,
          ocrNotes: invoiceForm.ocrNotes.trim() || null,
          lineItems: (invoiceForm.lineItems || []).map((item) => ({
            description: String(item.description ?? '').trim() || null,
            quantity: numericValue(String(item.quantity ?? '')),
            unitPrice: numericValue(String(item.unitPrice ?? '')),
            amount: numericValue(String(item.amount ?? '')),
          })).filter((item) => item.description || item.quantity != null || item.unitPrice != null || item.amount != null),
        },
      });

      if (!result.invoice?.id || result.invoice.organization_id !== selectedOrganizationId) {
        throw new Error('The invoice was not returned by the server.');
      }
      const sourceId = invoiceForm.sourceDocumentId;
      const sourceName = draftSource?.id === sourceId ? draftSource.file.name
        : documents.find(doc => doc.id === sourceId)?.original_filename;
      const sources = invoiceEditTarget?.documents || (sourceId ? [{ id: sourceId, original_filename: sourceName || t('Original file', 'الملف الأصلي') }] : []);
      setInvoiceReceipt({ id: result.invoice.id, number: result.invoice.invoice_number, scope: privateViewKey });
      setDocumentDownloadError('');
      setSyncFeedback(null);
      setSelectedRecord({ ...toInvoiceRecord({ ...result.invoice, documents: sources }), viewScope: privateViewKey, justSaved: true });
      setDraftSource(null);
      setInvoiceForm(blankInvoice());
      setInvoiceEditTarget(null);
      setInvoiceOffset(0);
      setVaultQuery('');
      setVaultFilter('all');
      if (invoiceForm.sourceDocumentId) setDocumentReloadKey(key => key + 1);
      setShowInvoiceForm(false);
      setInvoiceReloadKey((key) => key + 1);
    } catch (error) {
      setInvoiceFormError(error.message || 'Could not save this invoice.');
    } finally {
      setInvoiceSaving(false);
    }
  };

  // --------------------------------------------------------------------------
  // APP 1: Filtered Records & KPIs
  // --------------------------------------------------------------------------
  const filteredPrivateRecords = useMemo(() => {
    return privateRecords.filter((rec) => {
      if (vaultFilter === 'synced' && !rec.syncedToPublic) return false;
      if (vaultFilter === 'private' && rec.syncedToPublic) return false;
      if (/^[0-9]{4}$/.test(vaultFilter) && rec.year !== vaultFilter) return false;

      return matchesLoadedInvoiceQuery(rec, vaultQuery);
    });
  }, [privateRecords, vaultQuery, vaultFilter]);

  const vaultKPIs = useMemo(() => {
    const totalSpend = spendByCurrency(privateRecords);
    const uniqueFactories = new Set(privateRecords.map((r) => r.factory).filter(Boolean)).size;
    const syncedCount = privateRecords.filter((r) => r.syncedToPublic).length;
    return {
      totalRecords: privateRecords.length,
      totalSpend,
      uniqueFactories,
      syncedCount
    };
  }, [privateRecords]);

  // --------------------------------------------------------------------------
  // APP 1 -> APP 2: Explicitly approved, allowlisted publication
  // --------------------------------------------------------------------------
  const handleSyncToPublic = (record) => {
    if (!record?.firmName) return;

    // Only these explicitly selected fields may cross the private/public boundary.
    // Never copy tags, OCR notes, buyer, factory, SKU, prices, spend, or margin.
    const approvedProfile = {
      publicationStatus: 'local-preview',
      firmName: record.firmName,
      location: record.firmLocation,
      industry: record.industry,
      materials: record.material ? [record.material] : [],
      monthlyCapacity: record.capacity,
      certifications: [...(record.certifications || [])],
      openInternships: [...(record.internships || [])],
      approvalDate: localDate(),
      arabicKeywords: ''
    };

    setPublicFirms((prev) => {
      const exists = prev.some((firm) => firm.firmName === approvedProfile.firmName);
      if (exists) {
        return prev.map((firm) => {
          if (firm.firmName !== approvedProfile.firmName) return firm;
          return {
            ...firm,
            location: approvedProfile.location,
            industry: approvedProfile.industry,
            materials: Array.from(new Set([...firm.materials, ...approvedProfile.materials])),
            monthlyCapacity: approvedProfile.monthlyCapacity,
            certifications: Array.from(new Set([...firm.certifications, ...approvedProfile.certifications])),
            openInternships: Array.from(new Set([...firm.openInternships, ...approvedProfile.openInternships])),
            approvalDate: approvedProfile.approvalDate,
            publicationStatus: approvedProfile.publicationStatus,
            publicContacts: undefined,
            // Clear legacy hidden metadata that may have been copied from private tags.
            arabicKeywords: ''
          };
        });
      }

      return [{
        id: `PUB-${Date.now()}`,
        ...approvedProfile
      }, ...prev];
    });

    // This is a local-only preview until a persistent publication workflow is implemented.
    setSyncFeedback({
      firmName: record.firmName,
      stripped: ['Buyer identity', 'Factory identity and contact details', 'SKU and OCR notes', 'Unit cost, net spend, and margin', 'Private tags and source-document metadata'],
      published: [
        'Company name and location',
        'Industry',
        `Material: ${record.material}`,
        `Capacity: ${record.capacity}`,
        `Certifications: ${(record.certifications || []).join(', ')}`,
        `Internships: ${(record.internships || []).join(', ') || 'None listed'}`
      ]
    });
    setPendingPublish(null);
  };

  // --------------------------------------------------------------------------
  // APP 2: Filtered Public Firms & CSV Export
  // --------------------------------------------------------------------------
  const filteredPublicFirms = useMemo(() => {
    return publicFirms.filter((firm) => {
      if (industryFilter !== 'All' && firm.industry !== industryFilter) return false;
      if (certFilter !== 'All' && !firm.certifications.includes(certFilter)) return false;
      if (internshipsOnly && firm.openInternships.length === 0) return false;

      const searchable = [
        firm.firmName,
        firm.location,
        firm.industry,
        firm.arabicKeywords,
        ...firm.materials,
        ...firm.certifications,
        ...firm.openInternships
      ].join(' ');

      return matchesBilingualQuery(searchable, publicQuery);
    });
  }, [publicFirms, publicQuery, industryFilter, certFilter, internshipsOnly]);

  const handleDownloadCsv = () => {
    const headers = ['Firm Name', 'Location', 'Industry', 'Materials', 'Monthly Capacity', 'Certifications', 'Open Internships', 'Profile Status', 'Local Preview Date'];
    const csvCell = (value) => {
      // Neutralize spreadsheet formulas and correctly escape embedded quotes.
      // eslint-disable-next-line no-control-regex -- Intentional: ignore leading control characters before detecting spreadsheet formulas.
      const safe = String(value ?? '').replace(/^[\s\u0000-\u001f]*([=+@-])/, "'$1");
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = filteredPublicFirms.map((f) => [
      f.firmName, f.location, f.industry, f.materials.join('; '),
      f.monthlyCapacity, f.certifications.join('; '),
      f.openInternships.join('; '), f.publicationStatus === 'local-preview' ? 'Local preview (not published)' : 'Sample (fictional)',
      f.publicationStatus === 'local-preview' ? (f.approvalDate || '') : ''
    ].map(csvCell));
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'twinvault_supply_chain_preview.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // 4. RENDER
  // ============================================================================
  if (authMode === 'update' || (activeApp === 'vault' && (!session || authLoading))) {
    const authDark = isDarkMode;
    return (
      <div lang={language} dir={isArabic ? 'rtl' : 'ltr'} className={`min-h-screen flex items-center justify-center px-4 py-10 ${authDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
        <div className={`w-full max-w-md rounded-3xl border p-7 shadow-2xl ${authDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-indigo-600 text-white"><Layers className="w-6 h-6" /></div>
              <div><div className="font-bold text-xl tracking-tight">TwinVault</div><div className={`text-xs ${authDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('Private company workspace', 'مساحة العمل الخاصة بالشركة')}</div></div>
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={toggleDarkMode} className={`p-2 rounded-lg ${authDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`} aria-label={t('Toggle theme', 'تغيير المظهر')}>{authDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}</button>
              <button type="button" onClick={() => setLanguage(isArabic ? 'en' : 'ar')} className={`px-2 py-2 rounded-lg text-xs font-semibold ${authDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>{isArabic ? 'EN' : 'عربي'}</button>
            </div>
          </div>

          {authLoading ? (
            <div className="py-12 flex flex-col items-center gap-3 text-sm"><Loader2 className="w-6 h-6 animate-spin text-indigo-400" /><span className={authDark ? 'text-slate-400' : 'text-slate-500'}>{t('Checking your session...', 'جارٍ التحقق من جلسة الدخول...')}</span></div>
          ) : !isSupabaseConfigured ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-300">{t('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your local environment file, then restart Vite.', 'لم يتم إعداد Supabase. أضف VITE_SUPABASE_URL و VITE_SUPABASE_ANON_KEY إلى ملف البيئة المحلي ثم أعد تشغيل Vite.')}</div>
          ) : (
            <>
              <div className="mb-6">
                <h1 className="text-2xl font-bold">{authMode === 'forgot' ? t('Reset your password', 'إعادة تعيين كلمة المرور') :
                  authMode === 'update' ? t('Choose a new password', 'اختر كلمة مرور جديدة') :
                  authMode === 'signin' ? t('Welcome back', 'مرحباً بعودتك') : t('Create your account', 'أنشئ حسابك')}</h1>
                <p className={`text-sm mt-2 ${authDark ? 'text-slate-400' : 'text-slate-500'}`}>{recovering ? t('Use your verified company account.', 'استخدم حساب الشركة المؤكد.') : authMode === 'signin' ? t('Sign in to access your company’s private records.', 'سجّل الدخول للوصول إلى سجلات شركتك الخاصة.') : t('Create a TwinVault login. Your company workspace will be set up separately.', 'أنشئ حساب TwinVault. سيتم إعداد مساحة عمل شركتك في خطوة منفصلة.')}</p>
              </div>
              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {authMode !== 'update' && <div><label htmlFor="tv-auth-email" className={`block text-xs font-semibold mb-2 ${authDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('Email address', 'البريد الإلكتروني')}</label><input id="tv-auth-email" type="email" autoComplete="email" required value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} className={`w-full rounded-xl border px-4 py-3 text-sm outline-none focus:border-indigo-500 ${authDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`} placeholder="name@company.com" /></div>}
                {authMode !== 'forgot' && <div><label htmlFor="tv-auth-password" className={`block text-xs font-semibold mb-2 ${authDark ? 'text-slate-300' : 'text-slate-700'}`}>{t('Password', 'كلمة المرور')}</label><input id="tv-auth-password" type="password" autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} minLength={8} required value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} className={`w-full rounded-xl border px-4 py-3 text-sm outline-none focus:border-indigo-500 ${authDark ? 'bg-slate-950 border-slate-700 text-white' : 'bg-white border-slate-300 text-slate-900'}`} placeholder={t('At least 8 characters', '٨ أحرف على الأقل')} /></div>}
                {authError && <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{authError}</div>}
                {authNotice && <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">{authNotice}</div>}
                <button type="submit" disabled={authBusy} className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-4 py-3 text-sm font-bold text-white transition-colors">{authBusy && <Loader2 className="w-4 h-4 animate-spin" />}{authMode === 'forgot' ? t('Email reset link', 'إرسال رابط إعادة التعيين') :
                  authMode === 'update' ? t('Save password', 'حفظ كلمة المرور') :
                  authMode === 'signin' ? t('Sign in', 'تسجيل الدخول') : t('Create account', 'إنشاء حساب')}</button>
              </form>
              <div className={`text-center text-sm mt-6 ${authDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {authMode === 'signin' && <button type="button" className="mb-4 block w-full font-semibold text-indigo-400"
                  onClick={() => { setAuthPassword(''); setAuthError(''); setAuthNotice(''); setAuthMode('forgot'); }}>
                  {t('Forgot password?', 'نسيت كلمة المرور؟')}
                </button>}
                {authMode === 'update' ? <button type="button" onClick={handleSignOut}>{t('Cancel and sign out', 'إلغاء وتسجيل الخروج')}</button> : <>
                {authMode === 'signin' ? t('New to TwinVault?', 'ليس لديك حساب؟') : t('Already have an account?', 'لديك حساب بالفعل؟')}
                <button type="button" onClick={() => { setAuthPassword(''); setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setAuthError(''); setAuthNotice(''); }} className="ms-2 font-semibold text-indigo-400 hover:text-indigo-300">{authMode === 'signin' ? t('Create account', 'إنشاء حساب') : t('Sign in', 'تسجيل الدخول')}</button></>}
              </div>
            </>
          )}
          <button type="button" onClick={() => setActiveApp('public')} className={`w-full mt-5 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${authDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
            {t('Explore the Public Index', 'استكشف الدليل العام')}
          </button>
          <a href="/demo/index.html" className={`block mt-3 rounded-xl px-4 py-3 text-center text-sm font-semibold ${authDark ? 'text-indigo-300 hover:bg-slate-800' : 'text-indigo-700 hover:bg-slate-100'}`}>
            {t('Try with sample stock', 'جرّب المخزون ببيانات تجريبية')}
          </a>
          <div className={`mt-5 pt-5 border-t text-[11px] text-center ${authDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'}`}>{t('Your private company data is accessible only after authentication.', 'لا يمكن الوصول إلى بيانات شركتك الخاصة إلا بعد تسجيل الدخول.')}</div>
        </div>
      </div>
    );
  }

  if (readOnly && session) {
    return <ReadOnlyWorkspace key={privateViewKey} {...{
      t, language, setLanguage, organizations, selectWorkspace, money,
      signOut: handleSignOut, error: authError || organizationLoadError,
      organizationId: selectedOrganizationId, accessToken: session.access_token,
      records: privateRecords, loading: invoiceLoading, invoiceError: invoiceLoadError,
      more: moreInvoices, loadMore: () => setInvoiceOffset(n => n + 50),
      reload: () => selectWorkspace(selectedOrganizationId),
    }} />;
  }

  return (
    <div lang={language} dir={isArabic ? 'rtl' : 'ltr'} className={`min-h-screen transition-colors duration-300 ${activeApp === 'vault' ? (isDarkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900') : 'bg-slate-50 text-slate-900'} ${isDarkMode && activeApp === 'public' ? 'tv-dark-mode' : ''} ${!isDarkMode && activeApp === 'vault' ? 'tv-vault-light' : ''}`}>
      
      {/* TOP-LEVEL TWO-APP SWITCHER */}
      <header className={`sm:sticky top-0 z-40 border-b backdrop-blur-md ${activeApp === 'vault' ? (isDarkMode ? 'bg-slate-900/90 border-slate-800' : 'bg-white/90 border-slate-200') : 'bg-white/90 border-slate-200'}`}>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row items-center justify-between gap-3">
          
          {/* Brand Logo */}
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-xl ${activeApp === 'vault' ? 'bg-indigo-600 text-white' : 'bg-emerald-600 text-white'}`}>
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-lg tracking-tight">TwinVault</span>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${activeApp === 'vault' ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'}`}>
                  {activeApp === 'vault' ? t('Private', 'خاص') : t('Sample directory', 'دليل تجريبي')}
                </span>
              </div>
              <p className={`hidden lg:block text-xs ${activeApp === 'vault' ? 'text-slate-400' : 'text-slate-500'}`}>
                {activeApp === 'vault' ? t('Company workspace', 'مساحة عمل الشركة') : t('Supplier discovery', 'البحث عن الموردين')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap justify-center">
          <button
            type="button"
            onClick={toggleDarkMode}
            aria-pressed={isDarkMode}
            aria-label={isDarkMode ? t('Switch to light mode', 'التبديل إلى الوضع الفاتح') : t('Switch to dark mode', 'التبديل إلى الوضع الداكن')}
            title={isDarkMode ? t('Switch to light mode', 'التبديل إلى الوضع الفاتح') : t('Switch to dark mode', 'التبديل إلى الوضع الداكن')}
            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${activeApp === 'vault' && isDarkMode ? 'border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'} ${isDarkMode && activeApp === 'public' ? 'tv-theme-control-active' : ''}`}
          >
            {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span className="hidden lg:inline">{isDarkMode ? t('Light mode', 'الوضع الفاتح') : t('Dark mode', 'الوضع الداكن')}</span>
          </button>
          <div className={`flex items-center p-1 rounded-lg border text-xs font-semibold ${activeApp === 'vault' && isDarkMode ? 'border-slate-700 bg-slate-950' : 'border-slate-200 bg-slate-100'}`} aria-label="Language selector">
            <button type="button" onClick={() => setLanguage('en')} aria-pressed={!isArabic} className={`px-3 py-1.5 rounded-md transition-colors ${!isArabic ? (activeApp === 'vault' ? 'bg-slate-700 text-white' : 'bg-white text-slate-900 shadow-sm') : 'text-slate-400'}`}>EN</button>
            <button type="button" onClick={() => setLanguage('ar')} aria-pressed={isArabic} className={`px-3 py-1.5 rounded-md transition-colors ${isArabic ? (activeApp === 'vault' ? 'bg-slate-700 text-white' : 'bg-white text-slate-900 shadow-sm') : 'text-slate-400'}`}>عربي</button>
          </div>
          {/* Two-App Switcher Pills */}
          <div className={`order-last sm:order-none flex items-center p-1 rounded-xl border ${activeApp === 'vault' && isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
            <button
              onClick={() => setActiveApp('vault')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                activeApp === 'vault'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : (isDarkMode ? 'text-slate-600 hover:text-slate-900' : 'text-slate-600 hover:text-slate-900')
              }`}
            >
              <Lock className="w-4 h-4" />
              <span>{t('Internal Vault', 'الخزنة الداخلية')}</span>
            </button>
            <button
              onClick={() => setActiveApp('public')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                activeApp === 'public'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : (isDarkMode ? 'text-slate-400 hover:text-slate-200' : 'text-slate-600 hover:text-slate-900')
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>{t('Public Index', 'الدليل العام')}</span>
            </button>
          </div>
          {session && activeApp === 'vault' && (
            <button type="button" onClick={handleSignOut} className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${isDarkMode ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}>
              <LogOut className="w-4 h-4" /><span>{t('Sign out', 'تسجيل الخروج')}</span>
            </button>
          )}
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* APP 1: INTERNAL VAULT (PRIVATE SINGLE-TENANT ENTERPRISE ARCHIVE)     */}
      {/* ==================================================================== */}
      {activeApp === 'vault' && (
  <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">

    {!workspacePending && !organizationLoadError && session?.access_token && (
      <WorkspaceTeam workspaceId={selectedOrganizationId} accessToken={session.access_token}
        memberships={organizations} t={t} onSelect={selectWorkspace}
        locked={Boolean(ocrBusyDocumentId || invoiceSaving || invoiceDeleting || documentUploadBusy || organizationBusy)} />
    )}
    {workspacePending ? (
      <section className="min-h-[50vh] flex flex-col items-center justify-center text-center">
        <Loader2 className="w-10 h-10 text-indigo-400 animate-spin mb-4" />
        <h2 className="text-xl font-semibold text-white">
          {t('Loading your workspace...', 'جارٍ تحميل مساحة عملك...')}
        </h2>
      </section>
    ) : organizationLoadError ? (
      <section className="max-w-xl mx-auto mt-16 rounded-2xl border border-red-500/20 bg-slate-900 p-8 text-center">
        <ShieldCheck className="w-10 h-10 text-red-400 mx-auto mb-4" />
        <h2 className="text-xl font-bold text-white mb-2">
          {t('Could not load your workspace', 'تعذر تحميل مساحة عملك')}
        </h2>
        <p className="text-sm text-slate-400 mb-6">
          {organizationLoadError}
        </p>
        <button
          type="button"
          onClick={() => setOrganizationReloadKey((key) => key + 1)}
          className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
        >
          {t('Try Again', 'حاول مرة أخرى')}
        </button>
      </section>
    ) : organizations.length === 0 ? (
      <section className="max-w-xl mx-auto mt-16 rounded-2xl border border-slate-700 bg-slate-900 p-8 shadow-xl">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 flex items-center justify-center mb-5">
          <Building2 className="w-7 h-7 text-indigo-400" />
        </div>

        <h1 className="text-2xl font-bold text-white mb-2">
          {t('Set up your company workspace', 'أنشئ مساحة عمل شركتك')}
        </h1>

        <p className="text-sm text-slate-400 mb-7">
          {t(
            'Create your company workspace to start securely managing its private records.',
            'أنشئ مساحة عمل شركتك لبدء إدارة سجلاتها الخاصة بأمان.'
          )}
        </p>

        <form onSubmit={handleCreateOrganization} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-2">
              {t('Company name', 'اسم الشركة')}
            </label>
            <input
              type="text"
              value={organizationName}
              onChange={(event) => {
                setOrganizationName(event.target.value);
                setOrganizationError('');
              }}
              placeholder={t('Enter your company name', 'أدخل اسم شركتك')}
              minLength={2}
              maxLength={160}
              required
              className="w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {organizationError && (
            <p className="text-sm text-red-400">{organizationError}</p>
          )}

          <button
            type="submit"
            disabled={organizationBusy || organizationName.trim().length < 2}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed px-5 py-3 text-white font-semibold transition-colors"
          >
            {organizationBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('Creating workspace...', 'جارٍ إنشاء مساحة العمل...')}
              </>
            ) : (
              <>
                <Building2 className="w-4 h-4" />
                {t('Create Company Workspace', 'إنشاء مساحة عمل الشركة')}
              </>
            )}
          </button>
        </form>
      </section>
    ) : (
      <>
        {/* Top Action Bar */}
          
      
           <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-sm text-indigo-400 font-semibold mb-1">
                {organizations.find(
                  (membership) =>
                    membership.organizations?.id === selectedOrganizationId
                )?.organizations?.name || ''}
              </p>

              <h1 className="text-2xl font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-6 h-6 text-indigo-400" />
                {t('Private invoice archive', 'أرشيف خاص بالشركة')}
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">
                {t('Your organization’s private invoice records are loaded from its database.', 'يتم تحميل فواتير مؤسستك الخاصة من قاعدة بياناتها.')}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => {
                  pendingDocumentUpload.current = null;
                  setDocumentUploadError('');
                  setDocumentFile(null);
                  setShowDocumentUpload(true);
                }}
                disabled={!selectedOrganizationId}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white font-semibold text-sm"
              >
                <Upload className="w-4 h-4" />
                <span>{t('Upload Invoice File', 'رفع ملف فاتورة')}</span>
              </button>
              <button
                type="button"
                onClick={() => openManualInvoice()}
                disabled={!selectedOrganizationId}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-sm shadow-lg shadow-indigo-950/20"
              >
                <FileText className="w-4 h-4" />
                <span>{t('Add Invoice', 'إضافة فاتورة')}</span>
              </button>
            </div>
          </div>

          {/* Inventory, purchasing, sales and multi-location stock workspace */}
          {selectedOrganizationId && session?.access_token && (
            <InventoryWorkspace key={selectedOrganizationId}
              accessToken={session.access_token}
              organizationId={selectedOrganizationId}
              canPost={['owner', 'admin', 'manager'].includes(organizations.find(m => m.organizations?.id === selectedOrganizationId)?.role)}
              isArabic={isArabic}
            />
          )}

          {moreInvoices && (
            <p className="text-sm text-amber-400" role="status">
              {t('Totals and search cover loaded invoices only.', 'الإجماليات والبحث للفواتير المحملة فقط.')}
              <button type="button" disabled={invoiceLoading || Boolean(invoiceLoadError)} className="ms-2 underline"
                onClick={() => setInvoiceOffset(offset => offset + 50)}>{t('Load more invoices', 'تحميل المزيد من الفواتير')}</button>
            </p>
          )}
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>{t('DIGITIZED RECORDS', 'السجلات الرقمية')}</span>
                <FileText className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.totalRecords}</div>
              <div className="text-xs text-slate-500 mt-1">{t('Private database records', 'سجلات قاعدة البيانات الخاصة')}</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>{t('NET SPEND PROTECTED', 'إجمالي الإنفاق المحمي')}</span>
                <DollarSign className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-lg font-bold text-white mt-2 break-words">
                {vaultKPIs.totalSpend.length ? vaultKPIs.totalSpend.map(([code, total]) =>
                  <div key={code} dir="auto">{money(total, code)}</div>) : '—'}
              </div>
              <div className="text-xs text-emerald-400/80 mt-1">{t('Isolated from public app', 'معزول عن التطبيق العام')}</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>{t('ACTIVE FACTORIES', 'المصانع النشطة')}</span>
                <Factory className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.uniqueFactories}</div>
              <div className="text-xs text-slate-500 mt-1">{t('Confidential supplier list', 'قائمة موردين سرية')}</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>{t('SYNCED TO PUBLIC', 'المنشور للعامة')}</span>
                <Globe className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.syncedCount}</div>
              <div className="text-xs text-slate-500 mt-1">{t('Redacted capabilities only', 'القدرات المسموح بنشرها فقط')}</div>
            </div>
          </div>

          {currentReceipt && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-700 p-3 text-sm text-emerald-200">
              <span role="status">{t('Invoice saved:', 'تم حفظ الفاتورة:')} <bdi>{currentReceipt.number}</bdi></span>
              <button type="button" disabled={invoiceOpening} onClick={() => openSavedInvoice(currentReceipt.id)}
                className="rounded-lg bg-slate-800 px-3 py-2 font-semibold disabled:opacity-60">{t('Open saved invoice', 'فتح الفاتورة المحفوظة')}</button>
            </div>
          )}
          {invoiceOpenError?.scope === privateViewKey && <p role="alert" className="text-sm text-red-400">{t('Could not open the invoice. Try again or reload the workspace.', 'تعذر فتح الفاتورة. حاول مرة أخرى أو أعد تحميل مساحة العمل.')}</p>}

          {/* Private uploaded invoice files */}
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-white">{t('Private invoice files', 'ملفات الفواتير الخاصة')}</h2>
                <p className="text-xs text-slate-400 mt-1">{t('Stored in private organization-scoped cloud storage.', 'محفوظة في تخزين سحابي خاص بمؤسستك.')}</p>
              </div>
              <span className="text-xs text-slate-400">{documents.length} {t('files', 'ملفات')}</span>
            </div>
            {documentLoading ? (
              <p className="text-xs text-slate-400"><Loader2 className="w-4 h-4 animate-spin inline-block me-2" />{t('Loading files...', 'جارٍ تحميل الملفات...')}</p>
            ) : documentLoadError ? (
              <p role="alert" className="text-sm text-red-400">{documentLoadError}</p>
            ) : documents.length === 0 ? (
              <p className="text-xs text-slate-500">{t('No invoice files uploaded yet.', 'لم يتم رفع ملفات فواتير بعد.')}</p>
            ) : (
              <ul className="divide-y divide-slate-800">
                {documents.map((doc) => (
                  <li key={doc.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-200 truncate">{doc.original_filename}</p>
                      <p className="text-[11px] text-slate-500">{(doc.size_bytes / (1024 * 1024)).toFixed(2)} MB · {doc.created_at.slice(0, 10)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                    {!doc.invoice_id && (
                      <button
                        type="button"
                        onClick={() => openManualInvoice(doc.id)}
                        disabled={Boolean(ocrBusyDocumentId)}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
                      >
                        {t('Enter manually', 'إدخال يدوي')}
                      </button>
                    )}
                    {doc.invoice_id && <button type="button" disabled={invoiceOpening || documentLoading}
                      onClick={() => openSavedInvoice(doc.invoice_id)}
                      className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-200 disabled:opacity-60">
                      {t('Open linked invoice', 'فتح الفاتورة المرتبطة')}
                    </button>}
                    {invoiceOcrEnabled && !doc.invoice_id && <button
                      type="button"
                      onClick={() => handleExtractDocument(doc.id)}
                      disabled={Boolean(ocrBusyDocumentId)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 px-3 py-2 text-xs font-semibold text-white"
                    >
                      {ocrBusyDocumentId === doc.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                      {ocrBusyDocumentId === doc.id ? t('Extracting...', 'جارٍ الاستخراج...') : t('Extract data', 'استخراج البيانات')}
                    </button>}
                    <button
                      type="button"
                      onClick={() => handleDownloadDocument(doc.id)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-indigo-600 px-3 py-2 text-xs font-semibold text-slate-200"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('Download', 'تنزيل')}
                    </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {documentDownloadError && <p role="alert" className="text-xs text-red-400">{documentDownloadError}</p>}
            {documentOcrError && <p role="alert" className="text-xs text-red-400">{documentOcrError}</p>}
          </section>

          {/* Search & Quick Filter Chips */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                dir="auto"
                spellCheck="false"
                aria-label={t('Search private records', 'ابحث في السجلات الخاصة')}
                value={vaultQuery}
                onChange={(e) => setVaultQuery(e.target.value)}
                placeholder={t('Search by buyer, factory, material, SKU, or Arabic/English keyword (e.g., قطن, Nordstrom, المحلة)...', 'ابحث باسم المشتري أو المصنع أو الخامة أو رمز المنتج بالعربية أو الإنجليزية (مثال: قطن، Nordstrom، المحلة)...')}
                className="w-full ps-11 pe-10 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {vaultQuery && (
                <button
                  onClick={() => setVaultQuery('')}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 flex items-center gap-1 me-1">
                <Filter className="w-3.5 h-3.5" /> {t('Quick Filters:', 'فلاتر سريعة:')}
              </span>
              {[
                { key: 'all', label: t('All Records', 'كل السجلات') },
                { key: 'synced', label: t('Synced to Public', 'تم نشرها للعامة') },
                { key: 'private', label: t('Private Only', 'خاصة فقط') },
                ...[...new Set(privateRecords.map(record => record.year).filter(Boolean))]
                  .sort().reverse().map(year => ({ key: year, label: year }))
              ].map((chip) => (
                <button
                  key={chip.key}
                  onClick={() => setVaultFilter(chip.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    vaultFilter === chip.key
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Records Table */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            {!invoiceLoading && !invoiceLoadError && filteredPrivateRecords.length > 0 && (
              <div className="divide-y divide-slate-800 md:hidden">
                {filteredPrivateRecords.map(rec => (
                  <button key={rec.dbId} type="button" className="block w-full space-y-1.5 p-4 text-start text-sm"
                    onClick={() => { setSelectedRecord(rec); setSyncFeedback(null); }}>
                    <span className="flex justify-between gap-3">
                      <b className="break-all text-indigo-300">{rec.id}</b>
                      <b className="shrink-0 text-emerald-400">{money(rec.netSpend, rec.currencyCode)}</b>
                    </span>
                    <span className="block truncate text-white">{rec.firmName || rec.factory || rec.material || '—'}</span>
                    <span className="block text-xs text-slate-400">{rec.date || '—'} · {t('View invoice', 'عرض الفاتورة')}</span>
                  </button>
                ))}
              </div>
            )}
            <div className={!invoiceLoading && !invoiceLoadError && filteredPrivateRecords.length ? 'hidden md:block overflow-x-auto' : 'overflow-x-auto'}>
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-950/50">
                    <th className="py-3.5 px-4">{t('Record ID', 'رقم السجل')}</th>
                    <th className="py-3.5 px-4">{t('Date', 'التاريخ')}</th>
                    <th className="py-3.5 px-4">{t('Retail Buyer', 'المشتري')}</th>
                    <th className="py-3.5 px-4">{t('Factory (Private)', 'المصنع (خاص)')}</th>
                    <th className="py-3.5 px-4">{t('Material & SKU', 'الخامة ورمز المنتج')}</th>
                    <th className="py-3.5 px-4">{t('Net Spend', 'صافي الإنفاق')}</th>
                    <th className="py-3.5 px-4">{t('Public Status', 'حالة النشر')}</th>
                    <th className="py-3.5 px-4 text-end">{t('Action', 'إجراء')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-sm">
                  {invoiceLoading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin inline-block me-2" />
                        {t('Loading private invoices...', 'جارٍ تحميل الفواتير الخاصة...')}
                      </td>
                    </tr>
                  ) : invoiceLoadError ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center">
                        <p role="alert" className="text-sm text-red-400 mb-3">{invoiceLoadError}</p>
                        <button
                          type="button"
                          onClick={() => setInvoiceReloadKey((key) => key + 1)}
                          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                        >
                          {t('Retry loading invoices', 'إعادة تحميل الفواتير')}
                        </button>
                      </td>
                    </tr>
                  ) : filteredPrivateRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        {t('No invoices found for this workspace yet.', 'لا توجد فواتير في مساحة العمل هذه حتى الآن.')}
                      </td>
                    </tr>
                  ) : (
                    filteredPrivateRecords.map((rec) => (
                      <tr
                        key={rec.dbId}
                        onClick={() => {
                          setSelectedRecord(rec);
                          setSyncFeedback(null);
                        }}
                        className="hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-4 text-xs">
                          <div className="font-mono font-semibold text-indigo-300">{rec.id}</div>
                          <div className="mt-1 text-slate-300">{rec.firmName || t('Supplier not recorded', 'المورد غير مسجل')}</div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-300 text-xs">{rec.date}</td>
                        <td className="py-3.5 px-4 font-medium text-white">{rec.buyer}</td>
                        <td className="py-3.5 px-4 text-slate-300">
                          <div>{rec.factory || '—'}</div>
                          <div className="text-[11px] text-slate-500">{rec.factoryRegion}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-200">{rec.material}</div>
                          <div className="text-[11px] font-mono text-slate-500">{rec.sku}</div>
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-emerald-400">
                          {money(rec.netSpend, rec.currencyCode)}
                        </td>
                        <td className="py-3.5 px-4">
                          {rec.syncedToPublic ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Synced
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-400 border border-slate-700">
                              <Lock className="w-3 h-3" /> {t('Private only', 'خاصة فقط')}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-end">
                          <button className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-indigo-600 text-xs font-medium text-slate-200 transition-colors">
                            <Eye className="w-3.5 h-3.5" /> {t('View invoice', 'عرض الفاتورة')}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
              </>
          )}
     </main>
      )}

      {showInvoiceForm && activeApp === 'vault' && (!invoiceEditTarget || invoiceEditTarget.organizationId === selectedOrganizationId) && (
        <div className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="add-invoice-title" className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 mb-6">
              <div>
                <h2 id="add-invoice-title" className="text-xl font-bold text-white">{invoiceEditTarget ? t('Edit private invoice', 'تعديل فاتورة خاصة') : t('Add private invoice', 'إضافة فاتورة خاصة')}</h2>
                <p className="mt-1 text-sm text-slate-400">{t('Save this record to the selected company workspace.', 'احفظ هذا السجل في مساحة عمل الشركة المحددة.')}</p>
              </div>
              <button type="button" disabled={invoiceSaving} onClick={() => { setShowInvoiceForm(false); setDraftSource(null); }} aria-label={t('Close', 'إغلاق')} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveInvoice} className="space-y-5">
              {!invoiceEditTarget && <label className="block text-xs font-semibold text-slate-300">
                {t('Source file (optional)', 'الملف الأصلي (اختياري)')}
                <select className="mt-2 block w-full rounded-xl bg-slate-950 border border-slate-700 p-3 text-sm"
                  value={invoiceForm.sourceDocumentId || ''}
                  onChange={e => setInvoiceForm({ ...invoiceForm, sourceDocumentId: e.target.value || null })}>
                  <option value="">{t('No file', 'بدون ملف')}</option>
                  {documents.filter(doc => !doc.invoice_id).map(doc =>
                    <option key={doc.id} value={doc.id}>{doc.original_filename}</option>)}
                </select>
              </label>}
              {invoiceForm.sourceDocumentId && !invoiceEditTarget && (
                <div className="space-y-2">
                  {draftSource?.scope === privateViewKey && draftSource.id === invoiceForm.sourceDocumentId
                    && ['image/jpeg', 'image/png'].includes(draftSource.file.type) &&
                    <DraftSourceImage file={draftSource.file} label={t('View original photo', 'عرض الصورة الأصلية')} />}
                  <button type="button" onClick={() => handleDownloadDocument(invoiceForm.sourceDocumentId)}
                    className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200">
                    {t('Download original', 'تحميل الأصل')}
                  </button>
                  {documentDownloadError && <p role="alert" className="text-sm text-red-300">{documentDownloadError}</p>}
                </div>
              )}
              {invoiceForm.hasOcrSuggestions && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{t('OCR suggestions must be checked against the original invoice before saving. Arabic and English text may both appear.', 'يجب مراجعة اقتراحات التعرف الضوئي ومقارنتها بالفاتورة الأصلية قبل الحفظ. قد يظهر النص بالعربية والإنجليزية.')}</p>}
              {invoiceForm.sourceDocumentId && !invoiceForm.hasOcrSuggestions && !invoiceEditTarget && (
                <p className="rounded-lg border border-slate-700 p-3 text-xs text-slate-300">
                  {t('Original file uploaded privately. Enter the details from the invoice; leave the date blank if it isn’t shown.', 'تم رفع الملف الأصلي بشكل خاص. أدخل بيانات الفاتورة واترك التاريخ فارغًا إذا لم يظهر فيها.')}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  ['invoiceNumber', 'Invoice number', 'رقم الفاتورة', true],
                  ['invoiceDate', 'Invoice date (optional)', 'تاريخ الفاتورة (اختياري)', false, 'date'],
                  ['currencyCode', 'Currency code (EGP, USD…)', 'رمز العملة مثل EGP أو USD', true],
                  ['buyerName', 'Buyer name', 'اسم المشتري'],
                  ['supplierName', 'Supplier name', 'اسم المورد'],
                  ['factoryName', 'Factory name', 'اسم المصنع'],
                  ['factoryRegion', 'Factory location / region', 'موقع المصنع / المنطقة'],
                  ['material', 'Materials / products', 'الخامات / المنتجات'],
                  ['sku', 'SKU / product code', 'رمز المنتج'],
                  ['unitCost', 'Unit cost', 'تكلفة الوحدة', false, 'number'],
                  ['netSpend', 'Net spend / invoice total', 'صافي الإنفاق / إجمالي الفاتورة', false, 'number'],
                  ['marginPercent', 'Margin (%)', 'هامش الربح (%)', false, 'number'],
                  ['industry', 'Industry', 'الصناعة'],
                  ['capacity', 'Production capacity', 'الطاقة الإنتاجية'],
                ].map(([key, label, arabicLabel, required, type]) => (
                  <div key={key}>
                    <label htmlFor={`invoice-${key}`} className="mb-1.5 block text-xs font-semibold text-slate-300">{t(label, arabicLabel)}{required ? ' *' : ''}</label>
                    <input
                      id={`invoice-${key}`}
                      type={type || 'text'}
                      required={Boolean(required)}
                      pattern={key === 'currencyCode' ? '[A-Za-z]{3}' : undefined}
                      maxLength={key === 'currencyCode' ? 3 : key === 'material' ? INVOICE_MATERIAL_LIMIT : undefined}
                      min={type === 'number' ? '0' : undefined}
                      max={key === 'marginPercent' ? '100' : undefined}
                      step={type === 'number' ? 'any' : undefined}
                      value={invoiceForm[key]}
                      onChange={(event) => {
                        setConfirmedInvoice(null);
                        setInvoiceForm((current) => ({ ...current, [key]: event.target.value }));
                      }}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    {key === 'unitCost' && (invoiceForm.lineItems || []).length > 1 && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        {t('Multiple products detected: review each unit price below. This invoice-level field is intentionally left blank.', 'تم اكتشاف عدة منتجات: راجع سعر وحدة كل منتج بالأسفل. تُرك هذا الحقل فارغاً لأنه لا توجد تكلفة وحدة واحدة للفاتورة كلها.')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/60 p-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{t('Invoice line items', 'بنود الفاتورة')}</h3>
                    <p className="text-xs text-slate-400 mt-1">{t('All detected products and services are listed here. Review and correct them before saving.', 'تظهر هنا جميع المنتجات والخدمات المكتشفة. راجعها وصححها قبل الحفظ.')}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInvoiceForm((current) => ({ ...current,
                      netSpend: current.netSpend && Number(current.netSpend) === lineTotal(current.lineItems) ? '' : current.netSpend,
                      lineItems: [...current.lineItems, { description: '', quantity: '', unitPrice: '', amount: '' }] }))}
                    className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    + {t('Add line item', 'إضافة بند')}
                  </button>
                </div>
                {(invoiceForm.lineItems || []).length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-700 p-3 text-xs text-slate-500">{t('No line items were detected. You can add them manually.', 'لم يتم اكتشاف بنود. يمكنك إضافتها يدويًا.')}</p>
                ) : (
                  <div className="space-y-3">
                    {(invoiceForm.lineItems || []).map((item, index) => (
                      <div key={index} className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-lg border border-slate-800 p-3">
                        <div className="sm:col-span-5">
                          <label className="mb-1 block text-[11px] font-medium text-slate-400">{t('Description', 'الوصف')}</label>
                          <input
                            type="text"
                            dir="auto"
                            aria-label={t('Description', 'الوصف')}
                            value={item.description ?? ''}
                            onChange={(event) => setInvoiceForm((current) => {
                              const lineItems = current.lineItems.map((line, lineIndex) => lineIndex === index
                                ? { ...line, description: event.target.value, descriptionConfidence: null }
                                : line);
                              return { ...current, lineItems, material: summarizeInvoiceMaterials(lineItems) };
                            })}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-white"
                          />
                          {typeof item.descriptionConfidence === 'number' && item.descriptionConfidence < 0.85 && (
                            <p className="mt-1 text-[10px] text-amber-400">{t('Low OCR confidence — check against the original.', 'ثقة التعرف منخفضة — راجع الوصف في الفاتورة الأصلية.')}</p>
                          )}
                        </div>
                        {[
                          ['quantity', 'Quantity', 'الكمية'],
                          ['unitPrice', 'Unit price', 'سعر الوحدة'],
                          ['amount', 'Line total', 'إجمالي البند'],
                        ].map(([key, label, arabicLabel]) => (
                          <div key={key} className="sm:col-span-2">
                            <label className="mb-1 block text-[11px] font-medium text-slate-400">{t(label, arabicLabel)}</label>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              aria-label={t(label, arabicLabel)}
                              value={item[key] ?? ''}
                              onChange={(event) => setInvoiceForm((current) => {
                                const lineItems = current.lineItems.map((line, lineIndex) => {
                                  if (lineIndex !== index) return line;
                                  const updated = { ...line, [key]: event.target.value };
                                  if (key === 'quantity' || key === 'unitPrice') {
                                    updated.amount = String(lineAmount(updated.quantity, updated.unitPrice) ?? '');
                                  }
                                  return updated;
                                });
                                const total = lineTotal(lineItems);
                                return {
                                  ...current,
                                  lineItems,
                                  netSpend: current.netSpend !== '' && Number(current.netSpend) !== lineTotal(current.lineItems)
                                    ? current.netSpend : String(total ?? ''),
                                };
                              })}
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-sm text-white"
                            />
                          </div>
                        ))}
                        <div className="sm:col-span-1 flex items-end">
                          <button
                            type="button"
                            onClick={() => setInvoiceForm((current) => {
                              const lineItems = current.lineItems.filter((_, lineIndex) => lineIndex !== index);
                              const total = lineTotal(lineItems);
                              return {
                                ...current,
                                lineItems,
                                material: summarizeInvoiceMaterials(lineItems),
                                netSpend: current.netSpend !== '' && Number(current.netSpend) !== lineTotal(current.lineItems)
                                    ? current.netSpend : String(total ?? ''),
                              };
                            })}
                            aria-label={t('Remove line item', 'حذف البند')}
                            className="w-full rounded-lg border border-rose-900/70 px-2 py-2 text-xs text-rose-300 hover:bg-rose-950/40"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              <div>
                <label htmlFor="invoice-ocr-notes" className="mb-1.5 block text-xs font-semibold text-slate-300">{invoiceForm.hasOcrSuggestions ? t('Extracted text (reviewable)', 'النص المستخرج (قابل للمراجعة)') : t('Invoice notes (optional)', 'ملاحظات الفاتورة (اختياري)')}</label>
                <textarea
                  id="invoice-ocr-notes"
                  dir="auto"
                  rows={4}
                  value={invoiceForm.ocrNotes}
                  onChange={(event) => setInvoiceForm((current) => ({ ...current, ocrNotes: event.target.value }))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              {subtotal != null && <div className="text-sm text-slate-300">
                {t('Line subtotal', 'مجموع البنود')} · {money(subtotal, invoiceForm.currencyCode.toUpperCase())}
                <button type="button" className="ms-3 text-indigo-300 underline" onClick={() => {
                  setConfirmedInvoice(null);
                  setInvoiceForm({ ...invoiceForm, netSpend: String(subtotal) });
                }}>{t('Use subtotal', 'استخدم المجموع')}</button>
              </div>}
              {hasAdjustment && <label className="flex gap-2 items-start text-sm text-amber-300">
                <input type="checkbox" required checked={confirmed} onChange={e => setConfirmedInvoice(e.target.checked ? invoiceForm : null)} />
                {t('I verified the different totals, including any taxes or discounts.', 'راجعت اختلاف الإجماليات بما في ذلك الضرائب أو الخصومات.')}
              </label>}
              {invoiceFormError && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{invoiceFormError}</p>}
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 border-t border-slate-800 pt-4">
                <button type="button" disabled={invoiceSaving} onClick={() => { setShowInvoiceForm(false); setDraftSource(null); }} className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-300 hover:bg-slate-800">{t('Cancel', 'إلغاء')}</button>
                <button type="submit" disabled={invoiceSaving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">
                  {invoiceSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {invoiceSaving ? t('Saving...', 'جارٍ الحفظ...') : t('Save invoice', 'حفظ الفاتورة')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showDocumentUpload && activeApp === 'vault' && (
        <div className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="upload-document-title" className="w-full max-w-xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 id="upload-document-title" className="text-xl font-bold text-white">{t('Upload a private invoice file', 'رفع ملف فاتورة خاص')}</h2>
                <p className="mt-1 text-sm text-slate-400">{t('PDF, JPG, or PNG · maximum 25 MB. Files are private to this organization.', 'PDF أو JPG أو PNG · بحد أقصى 25 ميجابايت. الملفات خاصة بهذه المؤسسة.')}</p>
              </div>
              <button type="button" disabled={documentUploadBusy} onClick={() => setShowDocumentUpload(false)} aria-label={t('Close', 'إغلاق')} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleUploadDocument} onPaste={handlePasteDocument} className="space-y-4">
              <div className="rounded-xl border border-dashed border-slate-600 bg-slate-950 p-4">
                <label htmlFor="invoice-document-file" className="mb-2 block text-sm font-semibold text-slate-200">
                  {t('Choose an invoice file', 'اختر ملف الفاتورة')}
                </label>
                <input
                  id="invoice-document-file"
                  name="invoice-document-file"
                  ref={documentFileInput}
                  autoFocus
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(event) => {
                    pendingDocumentUpload.current = null;
                    setDocumentFile(event.target.files?.[0] || null);
                    setDocumentUploadError('');
                  }}
                  disabled={documentUploadBusy}
                  className="block w-full text-sm text-slate-200 file:me-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:font-semibold file:text-slate-100 hover:file:bg-slate-700 focus-visible:outline-2 focus-visible:outline-indigo-400 disabled:opacity-60"
                  aria-describedby="invoice-upload-tip"
                />
                <p id="invoice-upload-tip" className="mt-2 break-all text-xs text-slate-400">
                  {documentFile
                    ? `${documentFile.name} · ${(documentFile.size / (1024 * 1024)).toFixed(2)} MB`
                    : t('On a computer, you can also paste a JPG or PNG here.', 'على الكمبيوتر، يمكنك أيضاً لصق صورة JPG أو PNG هنا.')}
                </p>
              </div>
              {documentUploadError && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{documentUploadError}</p>}
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-200">
                {invoiceOcrEnabled
                  ? t('After uploading, choose Enter manually or Extract data. Review the suggestions before saving.', 'بعد الرفع، اختر إدخال يدوي أو استخراج البيانات. راجع الاقتراحات قبل الحفظ.')
                  : t('After uploading, enter the invoice details. Saving links the original file to the record.', 'بعد الرفع، أدخل بيانات الفاتورة. عند الحفظ يرتبط الملف الأصلي بالسجل.')}
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-3 border-t border-slate-800 pt-4">
                <button type="button" disabled={documentUploadBusy} onClick={() => setShowDocumentUpload(false)} className="rounded-xl border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-300 hover:bg-slate-800">{t('Cancel', 'إلغاء')}</button>
                <button type="submit" disabled={documentUploadBusy || !documentFile} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">
                  {documentUploadBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {documentUploadBusy ? t('Uploading...', 'جارٍ الرفع...') : t('Upload file', 'رفع الملف')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* APP 2: PUBLIC INDEX (OPEN B2B & RESEARCH DIRECTORY)                  */}
      {/* ==================================================================== */}
      {activeApp === 'public' && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          
          {/* Hero / Header */}
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900">
            {t('Prototype notice: this directory currently contains sample profiles and locally previewed entries only. It is not a live, verified public supplier database.', 'تنبيه النموذج الأولي: يحتوي هذا الدليل حاليًا على ملفات تعريف تجريبية وإدخالات معاينة محلية فقط، وليس قاعدة بيانات عامة مباشرة للموردين الموثقين.')}
          </div>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Globe className="w-6 h-6 text-emerald-600" />
                {t('Supply Chain & Research Preview', 'معاينة دليل سلاسل الإمداد والبحث')}
              </h1>
              <p className="text-sm text-slate-600 mt-0.5">
                {t('Explore fictional sample suppliers and locally previewed capabilities, certifications and internships. Private pricing, buyers and factory identities are excluded.', 'استكشف موردين افتراضيين وقدرات وشهادات وفرص تدريب في المعاينة المحلية. لا تظهر الأسعار الخاصة أو المشترون أو هويات المصانع.')}
              </p>
            </div>
            <button
              onClick={handleDownloadCsv}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{t('Download Preview Dataset (CSV)', 'تحميل بيانات المعاينة (CSV)')}</span>
            </button>
          </div>

          {/* Search & Filters */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-4">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute start-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                dir="auto"
                spellCheck="false"
                aria-label={t('Search public suppliers', 'ابحث عن الموردين')}
                value={publicQuery}
                onChange={(e) => setPublicQuery(e.target.value)}
                placeholder={t('Search preview suppliers by material, certification, location, or Arabic/English (e.g., قطن, GOTS, Packaging)...', 'ابحث عن الموردين حسب الخامة أو الشهادة أو الموقع بالعربية أو الإنجليزية (مثال: قطن، GOTS، تغليف)...')}
                className="w-full ps-11 pe-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-500"
              />
              {publicQuery && (
                <button
                  onClick={() => setPublicQuery('')}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Industry Filter */}
              <select
                value={industryFilter}
                onChange={(e) => setIndustryFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:border-emerald-500"
              >
                <option value="All">{t('All Industries', 'كل الصناعات')}</option>
                <option value="Textiles & Apparel">{t('Textiles & Apparel', 'المنسوجات والملابس')}</option>
                <option value="Home & Living">{t('Home & Living', 'المنزل والمعيشة')}</option>
                <option value="Sustainable Packaging">{t('Sustainable Packaging', 'التغليف المستدام')}</option>
              </select>

              {/* ESG Certification Filter */}
              <select
                value={certFilter}
                onChange={(e) => setCertFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:border-emerald-500"
              >
                <option value="All">{t('All ESG Certifications', 'كل شهادات الاستدامة')}</option>
                <option value="GOTS">{t('GOTS Organic', 'قطن عضوي - GOTS')}</option>
                <option value="OEKO-TEX">OEKO-TEX</option>
                <option value="ISO 9001">ISO 9001</option>
                <option value="FSC">{t('FSC Certified', 'معتمد من FSC')}</option>
              </select>

              {/* Open Internships Toggle */}
              <button
                onClick={() => setInternshipsOnly(!internshipsOnly)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  internshipsOnly
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <GraduationCap className="w-4 h-4" />
                <span>{t('Open Internships Only', 'فرص التدريب المتاحة فقط')}</span>
              </button>
            </div>
          </div>

          {/* Public Firm Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredPublicFirms.length === 0 ? (
              <div className="col-span-full py-12 text-center bg-white border border-slate-200 rounded-2xl text-slate-500">
                {t('No sample or local preview profiles match your filters.', 'لا توجد ملفات تجريبية أو معاينات محلية تطابق عوامل التصفية.')}
              </div>
            ) : (
              filteredPublicFirms.map((firm) => (
                <div
                  key={firm.id}
                  onClick={() => {
                    setSelectedFirm(firm);
                  }}
                  className="bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl p-5 shadow-sm hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-slate-900 text-lg">{firm.firmName}</h3>
                        <p className="text-xs text-slate-500">{firm.location} • {firm.industry}</p>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        <ShieldCheck className="w-3 h-3" /> {firm.publicationStatus === 'local-preview' ? t('Local preview', 'معاينة محلية') : t('Fictional sample', 'مثال افتراضي')}
                      </span>
                    </div>

                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                        {t('Material Capabilities', 'قدرات الخامات')}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {firm.materials.map((mat, idx) => (
                          <span key={idx} className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium">
                            {mat}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                      <span className="text-slate-500">{t('Monthly Capacity:', 'الطاقة الإنتاجية الشهرية:')}</span>
                      <span className="font-semibold text-slate-800">{firm.monthlyCapacity}</span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {firm.certifications.map((cert) => (
                        <span key={cert} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-medium">
                          <Award className="w-3 h-3" /> {cert}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                    {firm.openInternships.length > 0 ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600">
                        <Briefcase className="w-3.5 h-3.5" /> {firm.openInternships.length} Open Internship(s)
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">{t('No open internships', 'لا توجد فرص تدريب حالياً')}</span>
                    )}
                    <button type="button" onClick={(event) => { event.stopPropagation(); setSelectedFirm(firm); }} className="rounded-md px-2 py-2 text-xs font-semibold text-emerald-700 hover:underline">
                      {t('View Public Dossier →', 'عرض الملف العام ←')}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </main>
      )}

      {invoiceDeleteTarget && activeApp === 'vault' && invoiceDeleteTarget.organizationId === selectedOrganizationId && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="delete-invoice-title" aria-describedby="delete-invoice-warning"
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 text-white">
            <h2 id="delete-invoice-title" className="text-lg font-bold">{t('Delete invoice?', 'حذف الفاتورة؟')}</h2>
            <p id="delete-invoice-warning" className="break-words text-sm text-slate-300">
              {t('This permanently deletes the private invoice record. This cannot be undone.', 'سيؤدي هذا إلى حذف سجل الفاتورة الخاصة نهائياً ولا يمكن التراجع عنه.')} <strong>{invoiceDeleteTarget.id}</strong>
            </p>
            {invoiceDeleteError && <p role="alert" className="text-sm text-red-300">{invoiceDeleteError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus disabled={invoiceDeleting} className="rounded-lg border border-slate-600 px-4 py-2 text-sm"
                onClick={() => setInvoiceDeleteTarget(null)}>{t('Cancel', 'إلغاء')}</button>
              <button type="button" disabled={invoiceDeleting} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold disabled:opacity-60"
                onClick={handleDeleteInvoice}>{invoiceDeleting ? t('Deleting…', 'جارٍ الحذف…') : t('Permanently delete', 'حذف نهائي')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL 1: INSPECT SCAN (SPLIT-SCREEN DATABASE VS PAPER SCAN)          */}
      {/* ==================================================================== */}
      {selectedRecord && !invoiceDeleteTarget && selectedRecord.organizationId === selectedOrganizationId && (!selectedRecord.viewScope || selectedRecord.viewScope === privateViewKey) && activeApp === 'vault' && (
        <div role="dialog" aria-modal="true" aria-label={selectedRecord.id} className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 sticky top-0 bg-slate-900 z-10">
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold text-indigo-400">{selectedRecord.id}</span>
                {selectedRecord.date && <span className="text-sm font-semibold text-white">{selectedRecord.date}</span>}
              </div>
              <button
                aria-label={t('Close invoice', 'إغلاق الفاتورة')}
                onClick={() => setSelectedRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedRecord.justSaved && <p role="status" className="px-6 pt-4 text-sm font-semibold text-emerald-300">{t('Invoice saved', 'تم حفظ الفاتورة')}</p>}
            {/* Split-Screen Content */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
              
              {/* LEFT: Structured Database Record */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                  <Layers className="w-4 h-4" /> {t('Private invoice details', 'تفاصيل الفاتورة الخاصة')}
                </h3>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">{t('Supplier', 'المورد')}</div>
                    <div className="font-semibold text-white">{selectedRecord.firmName || '—'}</div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-xs text-slate-500">{t('Retail Buyer', 'المشتري')}</div>
                      <div className="font-semibold text-white">{selectedRecord.buyer || '—'}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">{t('Factory (Confidential)', 'المصنع (سري)')}</div>
                      <div className="font-semibold text-amber-300">{selectedRecord.factory || '—'}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">{t('Unit Cost', 'تكلفة الوحدة')}</div>
                      <div className="font-mono text-slate-200">{(selectedRecord.lineItems || []).length > 1
                          ? t('Varies by item', 'يختلف حسب المنتج')
                          : money(selectedRecord.unitCost, selectedRecord.currencyCode, 4)}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">{t('Net Spend & Margin', 'صافي الإنفاق وهامش الربح')}</div>
                      <div className="font-semibold text-emerald-400">
                        {money(selectedRecord.netSpend, selectedRecord.currencyCode)}{selectedRecord.margin != null && ' (' + selectedRecord.margin + '%)'}
                      </div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-800">
                    <div className="text-xs text-slate-500">{t('Material & SKU', 'الخامة ورمز المنتج')}</div>
                    <div className="text-slate-200 font-medium">{selectedRecord.material}</div>
                    <div className="text-xs font-mono text-slate-400 mt-0.5">{[selectedRecord.sku, selectedRecord.capacity].filter(Boolean).join(' · ')}</div>
                  </div>
                  {(selectedRecord.lineItems || []).length > 0 && (
                    <div className="pt-2 border-t border-slate-800">
                      <div className="text-xs text-slate-500 mb-2">{t('Invoice line items', 'بنود الفاتورة')}</div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="text-slate-500">
                            <tr>
                              <th className="py-1 pe-2 font-medium">{t('Description', 'الوصف')}</th>
                              <th className="py-1 px-2 font-medium text-end">{t('Qty', 'الكمية')}</th>
                              <th className="py-1 px-2 font-medium text-end">{t('Unit price', 'سعر الوحدة')}</th>
                              <th className="py-1 ps-2 font-medium text-end">{t('Total', 'الإجمالي')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800 text-slate-200">
                            {selectedRecord.lineItems.map((item, index) => (
                              <tr key={index}>
                                <td className="py-2 pe-2" dir="auto">{item.description || '—'}</td>
                                <td className="py-2 px-2 text-end tabular-nums">{item.quantity ?? '—'}</td>
                                <td className="py-2 px-2 text-end tabular-nums">{item.unitPrice ?? '—'}</td>
                                <td className="py-2 ps-2 text-end tabular-nums">{item.amount ?? '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  {selectedRecord.tags.length > 0 && <div className="pt-2 border-t border-slate-800">
                    <div className="text-xs text-slate-500 mb-1.5">{t('Bilingual Search Tags', 'وسوم البحث باللغتين')}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(selectedRecord.tags || []).map((tag, i) => (
                        <span key={i} className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-xs">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>}
                </div>

                {(canEditInvoice || canDeleteInvoice) && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-2">
                      {canEditInvoice && <button type="button" className="rounded-lg border border-slate-600 px-4 py-2 text-sm text-white"
                        onClick={() => openInvoiceEdit(selectedRecord)}>{t('Edit invoice', 'تعديل الفاتورة')}</button>}
                      {canDeleteInvoice && !selectedRecord.documents.length && <button type="button" className="rounded-lg border border-red-700 px-4 py-2 text-sm text-red-300"
                        onClick={() => { setInvoiceDeleteError(''); setInvoiceDeleteTarget(selectedRecord); }}>{t('Delete invoice', 'حذف الفاتورة')}</button>}
                    </div>
                    {canDeleteInvoice && selectedRecord.documents.length > 0 &&
                      <p className="text-xs text-slate-400">{t('Invoices with source files cannot be deleted.', 'لا يمكن حذف الفواتير المرتبطة بملفات أصلية.')}</p>}
                  </div>
                )}

                {/* Sync Redacted Capabilities Action */}
                <div className="pt-2">
                  <button
                    disabled={!selectedRecord.firmName}
                    onClick={() => { setPendingPublish(selectedRecord); setSyncFeedback(null); }}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>{selectedRecord.firmName ? t('Preview supplier profile locally', 'معاينة ملف المورد محلياً') :
                      t('Supplier name required for preview', 'يلزم اسم المورد للمعاينة')}</span>
                  </button>
                </div>

                {/* Redaction Breakdown Feedback */}
                {syncFeedback && (
                  <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-4 space-y-3 text-xs">
                    <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      Previewed redacted profile for "{syncFeedback.firmName}"
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-red-950/30 border border-red-900/50 rounded-lg p-2.5">
                        <div className="font-bold text-red-400 mb-1">EXCLUDED FROM PREVIEW (Remains Private):</div>
                        <ul className="space-y-0.5 text-red-200/80">
                          {syncFeedback.stripped.map((item, idx) => (
                            <li key={idx}>• {item}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-emerald-950/30 border border-emerald-900/50 rounded-lg p-2.5">
                        <div className="font-bold text-emerald-400 mb-1">PREVIEW ONLY (Not Published):</div>
                        <ul className="space-y-0.5 text-emerald-200/80">
                          {syncFeedback.published.map((item, idx) => (
                            <li key={idx}>• {item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Original source document: never fabricate a scan preview. */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                  <FileText className="w-4 h-4" /> {t('Original source document', 'المستند الأصلي')}
                </h3>
                {selectedRecord.documents.length ? (
                  <div className="space-y-2">
                    {selectedRecord.documents.map(doc => (
                      <button key={doc.id} type="button" className="block rounded-xl bg-indigo-600 p-3 text-sm text-white break-all"
                        onClick={() => handleDownloadDocument(doc.id)}>
                        {t('Download original', 'تحميل الأصل')} · {doc.original_filename}
                      </button>
                    ))}
                    {documentDownloadError && <p role="alert" className="text-red-300">{documentDownloadError}</p>}
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/70 p-5 space-y-2">
                    <p className="text-sm font-semibold text-slate-200">
                      {t('No original file is linked to this invoice yet.', 'لا يوجد ملف أصلي مرتبط بهذه الفاتورة حتى الآن.')}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL 2: PUBLICATION APPROVAL PREVIEW                                */}
      {/* ==================================================================== */}
      {pendingPublish && (
        <div className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="publish-review-title" className="bg-slate-900 border border-slate-700 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="publish-review-title" className="text-xl font-bold text-white">Review public information</h3>
                <p className="text-sm text-slate-400 mt-1">This preview stays in your browser. Public publishing is disabled.</p>
              </div>
              <button type="button" onClick={() => setPendingPublish(null)} aria-label="Close publication review" className="p-2 rounded-lg text-slate-400 hover:bg-slate-800"><X className="w-5 h-5" /></button>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">{t('Included in this local preview', 'البيانات المعروضة في هذه المعاينة المحلية')}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div><div className="text-slate-400 text-xs">Company</div><div className="text-white font-semibold">{pendingPublish.firmName}</div></div>
                <div><div className="text-slate-400 text-xs">Location</div><div className="text-white">{pendingPublish.firmLocation}</div></div>
                <div><div className="text-slate-400 text-xs">Industry</div><div className="text-white">{pendingPublish.industry}</div></div>
                <div><div className="text-slate-400 text-xs">Capacity</div><div className="text-white">{pendingPublish.capacity}</div></div>
                <div className="sm:col-span-2"><div className="text-slate-400 text-xs">Material</div><div className="text-white">{pendingPublish.material}</div></div>
                <div className="sm:col-span-2"><div className="text-slate-400 text-xs">Certifications</div><div className="text-white">{(pendingPublish.certifications || []).join(', ') || 'None'}</div></div>
                <div className="sm:col-span-2"><div className="text-slate-400 text-xs">Internships</div><div className="text-white">{(pendingPublish.internships || []).join(', ') || 'None'}</div></div>
              </div>
            </div>
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-4 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-rose-300">Will remain private</div>
              <p className="text-sm text-slate-200">Buyer names, factory names and contacts, SKU, invoice notes, tags, unit costs, net spend, and margins.</p>
            </div>
            <p className="text-xs text-amber-200">Prototype notice: approving this preview only changes this browser session's local sample directory. Nothing is sent to a public database or published online.</p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-3">
              <button type="button" onClick={() => setPendingPublish(null)} className="px-4 py-2.5 rounded-xl border border-slate-600 text-slate-200 hover:bg-slate-800">Cancel</button>
              <button type="button" disabled={!pendingPublish.firmName} onClick={() => handleSyncToPublic(pendingPublish)} className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">Approve local preview only</button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL 3: PUBLIC DOSSIER (APP 2)                                      */}
      {/* ==================================================================== */}
      {selectedFirm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="public-dossier-title" className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-4 sm:px-6">
              <div>
                <h3 id="public-dossier-title" className="text-lg font-bold text-slate-900">{selectedFirm.firmName}</h3>
                <p className="text-xs text-slate-500">{selectedFirm.location} • {selectedFirm.industry}</p>
              </div>
              <button
                type="button"
                aria-label={t('Close public profile', 'إغلاق الملف العام')}
                onClick={() => setSelectedFirm(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="min-h-0 space-y-5 overflow-y-auto p-4 text-sm sm:p-6">
              <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{selectedFirm.publicationStatus === 'local-preview' ? t('Local preview, not published. Private factory identities, pricing, and buyer contracts are not displayed.', 'معاينة محلية غير منشورة. لا تظهر هويات المصانع الخاصة أو الأسعار أو عقود المشترين.') : t('Fictional sample profile, not a verified supplier.', 'ملف افتراضي تجريبي، وليس مورداً موثقاً.')}</span>
              </div>

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">{t('Material Capabilities', 'قدرات الخامات')}</div>
                <div className="flex flex-wrap gap-2">
                  {selectedFirm.materials.map((m, i) => (
                    <span key={i} className="px-3 py-1 rounded-lg bg-slate-100 text-slate-800 font-medium text-xs">
                      {m}
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">{t('Monthly Capacity', 'الطاقة الإنتاجية الشهرية')}</div>
                  <div className="font-semibold text-slate-900">{selectedFirm.monthlyCapacity}</div>
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">{t('Certifications', 'الشهادات')}</div>
                  <div className="font-semibold text-slate-900">{selectedFirm.certifications.join(', ')}</div>
                </div>
              </div>

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">{t('Open Student Internships', 'فرص تدريب الطلاب')}</div>
                {selectedFirm.openInternships.length > 0 ? (
                  <ul className="space-y-1 text-slate-700">
                    {selectedFirm.openInternships.map((role, idx) => (
                      <li key={idx} className="flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-emerald-600" /> {role}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-400 text-xs">{t('No active internship openings at this time.', 'لا توجد فرص تدريب متاحة حالياً.')}</p>
                )}
              </div>

              <PublicCompanyContact key={selectedFirm.id} listing={selectedFirm} language={language} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
