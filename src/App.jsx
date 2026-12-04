import React, { useState, useMemo } from 'react';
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
  Sparkles,
  ArrowRightLeft,
  Filter,
  Send,
  GraduationCap,
  Award,
  Layers,
  AlertCircle
} from 'lucide-react';

// ============================================================================
// 1. BILINGUAL SEARCH ENGINE (ENGLISH + ARABIC NORMALIZATION & ALIASES)
// ============================================================================

/**
 * Normalizes Arabic text by unifying Alef variants, Teh Marbuta, Alef Maksura,
 * and stripping diacritics (Tashkeel) so queries match forgivingly.
 */
function normalizeArabic(text) {
  if (!text) return '';
  return text
    .toString()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Strip Arabic diacritics
    .replace(/[أإآ]/g, 'ا')                // Normalize Alef
    .replace(/ة/g, 'ه')                    // Normalize Teh Marbuta
    .replace(/ى/g, 'ي')                    // Normalize Alef Maksura
    .trim();
}

/**
 * Cross-language alias dictionary mapping English <-> Arabic supply chain terms.
 */
const BILINGUAL_ALIASES = [
  ['cotton', 'قطن'],
  ['organic', 'عضوي'],
  ['bamboo', 'خيزران'],
  ['polyester', 'بوليستر'],
  ['recycled', 'معاد تدويره'],
  ['packaging', 'تغليف'],
  ['mahalla', 'المحلة', 'المحله'],
  ['cairo', 'القاهرة', 'القاهره'],
  ['nordstrom', 'نوردستروم'],
  ['linen', 'كتان'],
  ['leather', 'جلد'],
  ['textiles', 'منسوجات', 'نسيج'],
  ['apparel', 'ملابس'],
  ['hm', 'h&m', 'اتش اند ام']
];

/**
 * Checks if a searchable text block matches a user query using both
 * normalized direct matching and bilingual alias expansion.
 */
function matchesBilingualQuery(searchableText, query) {
  if (!query || !query.trim()) return true;
  const normText = normalizeArabic(searchableText);
  const normQuery = normalizeArabic(query);

  // Direct substring match
  if (normText.includes(normQuery)) return true;

  // Check alias groups
  for (const group of BILINGUAL_ALIASES) {
    const normalizedGroup = group.map(normalizeArabic);
    const queryMatchesGroup = normalizedGroup.some(
      (term) => normQuery.includes(term) || term.includes(normQuery)
    );
    if (queryMatchesGroup) {
      const textMatchesGroup = normalizedGroup.some((term) => normText.includes(term));
      if (textMatchesGroup) return true;
    }
  }
  return false;
}

// ============================================================================
// 2. INITIAL MOCK DATASETS (PRIVATE VAULT & PUBLIC INDEX)
// ============================================================================

const INITIAL_PRIVATE_RECORDS = [
  {
    id: 'INV-2026-0941',
    date: '2026-11-14',
    year: '2026',
    buyer: 'Nordstrom Inc.',
    factory: 'Al-Mahalla Textile Co.',
    factoryRegion: 'El-Mahalla El-Kubra, Egypt',
    material: '100% GOTS Organic Combed Cotton',
    sku: 'TEX-COT-402',
    unitCost: '$4.20 / yd',
    netSpend: 84000,
    margin: '28.5%',
    capacity: '45,000 yds / mo',
    certifications: ['GOTS', 'OEKO-TEX'],
    internships: ['Supply Chain QA Intern', 'Textile Sourcing Trainee'],
    industry: 'Textiles & Apparel',
    firmName: 'Delta Nile Apparel OEM',
    firmLocation: 'Cairo, Egypt',
    tags: ['Organic', 'Cotton', 'قطن', 'عضوي', 'المحلة', 'Nordstrom'],
    ocrNotes: 'تم فحص الجودة والموافقة — Batch #44B approved by customs. Handwritten note: Urgent Q4 restock.',
    syncedToPublic: true
  },
  {
    id: 'INV-2026-0938',
    date: '2026-10-28',
    year: '2026',
    buyer: 'H&M Conscious',
    factory: 'Bosphorus Eco-Weave',
    factoryRegion: 'Bursa, Turkey',
    material: 'Recycled Polyester & Bamboo Blend',
    sku: 'ECO-BAM-118',
    unitCost: '$3.65 / yd',
    netSpend: 62500,
    margin: '24.0%',
    capacity: '60,000 yds / mo',
    certifications: ['OEKO-TEX', 'ISO 9001'],
    internships: ['ESG Compliance Intern'],
    industry: 'Textiles & Apparel',
    firmName: 'Mediterranean Looms Ltd.',
    firmLocation: 'Alexandria, Egypt',
    tags: ['Bamboo', 'Polyester', 'Recycled', 'خيزران', 'بوليستر', 'معاد تدويره'],
    ocrNotes: 'Customs cleared Port Said. مستند رقم 882 — Verified recycled fiber certificate attached.',
    syncedToPublic: true
  },
  {
    id: 'INV-2025-0812',
    date: '2025-09-19',
    year: '2025',
    buyer: 'Zara Home',
    factory: 'Sharqia Linen Works',
    factoryRegion: '10th of Ramadan, Egypt',
    material: 'Unbleached Belgian-Grade Linen',
    sku: 'LIN-HOM-209',
    unitCost: '$5.10 / yd',
    netSpend: 51000,
    margin: '31.2%',
    capacity: '25,000 yds / mo',
    certifications: ['ISO 9001'],
    internships: [],
    industry: 'Home & Living',
    firmName: 'Nile Craft Exports',
    firmLocation: 'Giza, Egypt',
    tags: ['Linen', 'كتان', 'Home', 'Zara'],
    ocrNotes: 'ملاحظة: تسليم الدفعة الأولى — Grade A weave verified, zero defects.',
    syncedToPublic: false
  },
  {
    id: 'INV-2025-0794',
    date: '2025-06-05',
    year: '2025',
    buyer: 'Sephora MENA',
    factory: 'Alexandria Kraft & Box',
    factoryRegion: 'Borg El Arab, Egypt',
    material: 'FSC Recycled Rigid Packaging',
    sku: 'PKG-FSC-901',
    unitCost: '$0.48 / unit',
    netSpend: 38400,
    margin: '34.0%',
    capacity: '250,000 units / mo',
    certifications: ['ISO 9001', 'FSC'],
    internships: ['Packaging Design Intern'],
    industry: 'Sustainable Packaging',
    firmName: 'Pharos Pack & Print',
    firmLocation: 'Alexandria, Egypt',
    tags: ['Packaging', 'Recycled', 'تغليف', 'معاد تدويره'],
    ocrNotes: 'تم اعتماد العينة النهائية — Matte soy-ink finish approved for retail.',
    syncedToPublic: true
  }
];

const INITIAL_PUBLIC_FIRMS = [
  {
    id: 'PUB-01',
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

const OCR_SAMPLE_TEMPLATES = [
  {
    buyer: 'Marks & Spencer',
    factory: 'Kafr El-Dawar Spinning',
    factoryRegion: 'Beheira, Egypt',
    material: 'Organic Cotton & Elastane Jersey',
    sku: 'TEX-JRS-512',
    unitCost: '$4.55 / yd',
    netSpend: 72800,
    margin: '26.8%',
    capacity: '50,000 yds / mo',
    certifications: ['GOTS', 'ISO 9001'],
    internships: ['Junior Merchandiser Intern'],
    industry: 'Textiles & Apparel',
    firmName: 'Delta Nile Apparel OEM',
    firmLocation: 'Cairo, Egypt',
    tags: ['Cotton', 'Organic', 'قطن', 'عضوي', 'القاهرة'],
    ocrNotes: 'مسح ضوئي تلقائي — Customs stamp #9912. Weight 180gsm confirmed.'
  },
  {
    buyer: 'Lululemon Athletica',
    factory: 'Suez Eco-Polymers',
    factoryRegion: 'Ain Sokhna, Egypt',
    material: 'Recycled Ocean-Bound Polyester',
    sku: 'ECO-PLY-774',
    unitCost: '$5.40 / yd',
    netSpend: 94500,
    margin: '29.4%',
    capacity: '40,000 yds / mo',
    certifications: ['OEKO-TEX', 'ISO 9001'],
    internships: ['Sustainability Analyst Intern'],
    industry: 'Textiles & Apparel',
    firmName: 'Red Sea Technical Textiles',
    firmLocation: 'Suez, Egypt',
    tags: ['Polyester', 'Recycled', 'بوليستر', 'معاد تدويره'],
    ocrNotes: 'تمت المطابقة مع الفاتورة الورقية — GRS certificate verified.'
  }
];

// ============================================================================
// 3. MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  // Top-level app switcher: 'vault' (APP 1) or 'public' (APP 2)
  const [activeApp, setActiveApp] = useState('vault');

  // APP 1: Internal Vault State
  const [privateRecords, setPrivateRecords] = useState(INITIAL_PRIVATE_RECORDS);
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultFilter, setVaultFilter] = useState('all'); // all | synced | private | 2026 | 2025
  const [selectedRecord, setSelectedRecord] = useState(null);
  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [ocrCounter, setOcrCounter] = useState(944);
  const [syncFeedback, setSyncFeedback] = useState(null);

  // APP 2: Public Index State
  const [publicFirms, setPublicFirms] = useState(INITIAL_PUBLIC_FIRMS);
  const [publicQuery, setPublicQuery] = useState('');
  const [industryFilter, setIndustryFilter] = useState('All');
  const [certFilter, setCertFilter] = useState('All');
  const [internshipsOnly, setInternshipsOnly] = useState(false);
  const [selectedFirm, setSelectedFirm] = useState(null);
  const [dossierActionMsg, setDossierActionMsg] = useState(null);

  // --------------------------------------------------------------------------
  // APP 1: Filtered Records & KPIs
  // --------------------------------------------------------------------------
  const filteredPrivateRecords = useMemo(() => {
    return privateRecords.filter((rec) => {
      if (vaultFilter === 'synced' && !rec.syncedToPublic) return false;
      if (vaultFilter === 'private' && rec.syncedToPublic) return false;
      if (vaultFilter === '2026' && rec.year !== '2026') return false;
      if (vaultFilter === '2025' && rec.year !== '2025') return false;

      const searchable = [
        rec.id,
        rec.buyer,
        rec.factory,
        rec.factoryRegion,
        rec.material,
        rec.sku,
        rec.firmName,
        rec.ocrNotes,
        ...(rec.tags || [])
      ].join(' ');

      return matchesBilingualQuery(searchable, vaultQuery);
    });
  }, [privateRecords, vaultQuery, vaultFilter]);

  const vaultKPIs = useMemo(() => {
    const totalSpend = privateRecords.reduce((sum, r) => sum + r.netSpend, 0);
    const uniqueFactories = new Set(privateRecords.map((r) => r.factory)).size;
    const syncedCount = privateRecords.filter((r) => r.syncedToPublic).length;
    return {
      totalRecords: privateRecords.length,
      totalSpend,
      uniqueFactories,
      syncedCount
    };
  }, [privateRecords]);

  // --------------------------------------------------------------------------
  // APP 1: Simulate Paper Upload (OCR) with unique incrementing ID
  // --------------------------------------------------------------------------
  const handleRunOcrSimulation = () => {
    if (isScanningOcr) return;
    setIsScanningOcr(true);

    setTimeout(() => {
      const template = OCR_SAMPLE_TEMPLATES[ocrCounter % OCR_SAMPLE_TEMPLATES.length];
      const newId = `INV-2026-0${ocrCounter}`;
      const newRecord = {
        ...template,
        id: newId,
        date: '2026-12-04',
        year: '2026',
        syncedToPublic: false
      };

      setPrivateRecords((prev) => [newRecord, ...prev]);
      setOcrCounter((prev) => prev + 1);
      setIsScanningOcr(false);
    }, 900);
  };

  // --------------------------------------------------------------------------
  // APP 1 -> APP 2: Sync Redacted Capabilities
  // --------------------------------------------------------------------------
  const handleSyncToPublic = (record) => {
    // 1. Mark record as synced in APP 1
    setPrivateRecords((prev) =>
      prev.map((r) => (r.id === record.id ? { ...r, syncedToPublic: true } : r))
    );
    setSelectedRecord((prev) => (prev && prev.id === record.id ? { ...prev, syncedToPublic: true } : prev));

    // 2. Add or update sanitized firm profile in APP 2
    setPublicFirms((prev) => {
      const exists = prev.some((f) => f.firmName === record.firmName);
      if (exists) {
        return prev.map((f) => {
          if (f.firmName !== record.firmName) return f;
          const mergedMaterials = Array.from(new Set([...f.materials, record.material]));
          const mergedCerts = Array.from(new Set([...f.certifications, ...record.certifications]));
          const mergedInternships = Array.from(new Set([...f.openInternships, ...record.internships]));
          return {
            ...f,
            materials: mergedMaterials,
            certifications: mergedCerts,
            openInternships: mergedInternships,
            verifiedDate: record.date
          };
        });
      }
      return [
        {
          id: `PUB-${Date.now()}`,
          firmName: record.firmName,
          location: record.firmLocation,
          industry: record.industry,
          materials: [record.material],
          monthlyCapacity: record.capacity,
          certifications: record.certifications,
          openInternships: record.internships,
          verifiedDate: record.date,
          arabicKeywords: (record.tags || []).join(' ')
        },
        ...prev
      ];
    });

    setSyncFeedback({
      firmName: record.firmName,
      stripped: ['Factory: ' + record.factory, 'Unit Cost: ' + record.unitCost, 'Net Spend: $' + record.netSpend.toLocaleString(), 'Buyer: ' + record.buyer],
      published: ['Material: ' + record.material, 'Capacity: ' + record.capacity, 'Certs: ' + record.certifications.join(', '), 'Internships: ' + (record.internships.length ? record.internships.join(', ') : 'None listed')]
    });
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
    const headers = ['Firm Name', 'Location', 'Industry', 'Materials', 'Monthly Capacity', 'Certifications', 'Open Internships', 'Verified Date'];
    const rows = filteredPublicFirms.map((f) => [
      `"${f.firmName}"`,
      `"${f.location}"`,
      `"${f.industry}"`,
      `"${f.materials.join('; ')}"`,
      `"${f.monthlyCapacity}"`,
      `"${f.certifications.join('; ')}"`,
      `"${f.openInternships.join('; ')}"`,
      `"${f.verifiedDate}"`
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'twinvault_sanitized_supply_chain_index.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // ============================================================================
  // 4. RENDER
  // ============================================================================
  return (
    <div className={`min-h-screen transition-colors duration-300 ${activeApp === 'vault' ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
      
      {/* TOP-LEVEL TWO-APP SWITCHER */}
      <header className={`sticky top-0 z-40 border-b backdrop-blur-md ${activeApp === 'vault' ? 'bg-slate-900/90 border-slate-800' : 'bg-white/90 border-slate-200'}`}>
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
                  Dual-App Prototype
                </span>
              </div>
              <p className={`text-xs ${activeApp === 'vault' ? 'text-slate-400' : 'text-slate-500'}`}>
                Private Financials Never Leave APP 1
              </p>
            </div>
          </div>

          {/* Two-App Switcher Pills */}
          <div className={`flex items-center p-1 rounded-xl border ${activeApp === 'vault' ? 'bg-slate-950 border-slate-800' : 'bg-slate-100 border-slate-200'}`}>
            <button
              onClick={() => setActiveApp('vault')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                activeApp === 'vault'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lock className="w-4 h-4" />
              <span>APP 1: Internal Vault</span>
            </button>
            <button
              onClick={() => setActiveApp('public')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
                activeApp === 'public'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-4 h-4" />
              <span>APP 2: Public Index</span>
            </button>
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* APP 1: INTERNAL VAULT (PRIVATE SINGLE-TENANT ENTERPRISE ARCHIVE)     */}
      {/* ==================================================================== */}
      {activeApp === 'vault' && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          
          {/* Top Action Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-6 h-6 text-indigo-400" />
                Single-Tenant Private Archive
              </h1>
              <p className="text-sm text-slate-400 mt-0.5">
                Instant bilingual search across digitized invoices, factory rates, and buyer contracts.
              </p>
            </div>
            <button
              onClick={handleRunOcrSimulation}
              disabled={isScanningOcr}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-sm shadow-lg shadow-indigo-950/50 transition-all cursor-pointer"
            >
              <Upload className={`w-4 h-4 ${isScanningOcr ? 'animate-bounce' : ''}`} />
              <span>{isScanningOcr ? 'Scanning & Extracting OCR...' : 'Simulate Paper Upload (OCR)'}</span>
            </button>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>DIGITIZED RECORDS</span>
                <FileText className="w-4 h-4 text-indigo-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.totalRecords}</div>
              <div className="text-xs text-slate-500 mt-1">100% OCR indexed</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>NET SPEND PROTECTED</span>
                <DollarSign className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">${vaultKPIs.totalSpend.toLocaleString()}</div>
              <div className="text-xs text-emerald-400/80 mt-1">Isolated from public app</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>ACTIVE FACTORIES</span>
                <Factory className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.uniqueFactories}</div>
              <div className="text-xs text-slate-500 mt-1">Confidential supplier list</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
                <span>SYNCED TO PUBLIC</span>
                <Globe className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-2xl font-bold text-white mt-2">{vaultKPIs.syncedCount}</div>
              <div className="text-xs text-slate-500 mt-1">Redacted capabilities only</div>
            </div>
          </div>

          {/* Search & Quick Filter Chips */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={vaultQuery}
                onChange={(e) => setVaultQuery(e.target.value)}
                placeholder="Search by buyer, factory, material, SKU, or Arabic/English keyword (e.g., قطن, Nordstrom, المحلة)..."
                className="w-full pl-11 pr-10 py-3 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {vaultQuery && (
                <button
                  onClick={() => setVaultQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 flex items-center gap-1 mr-1">
                <Filter className="w-3.5 h-3.5" /> Quick Filters:
              </span>
              {[
                { key: 'all', label: 'All Records' },
                { key: 'synced', label: 'Synced to Public' },
                { key: 'private', label: 'Private Only' },
                { key: '2026', label: '2026' },
                { key: '2025', label: '2025' }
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
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400 bg-slate-950/50">
                    <th className="py-3.5 px-4">Record ID</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4">Retail Buyer</th>
                    <th className="py-3.5 px-4">Factory (Private)</th>
                    <th className="py-3.5 px-4">Material & SKU</th>
                    <th className="py-3.5 px-4">Net Spend</th>
                    <th className="py-3.5 px-4">Public Status</th>
                    <th className="py-3.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-sm">
                  {filteredPrivateRecords.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No matching records found. Try searching "قطن", "Cotton", "Nordstrom", or clear filters.
                      </td>
                    </tr>
                  ) : (
                    filteredPrivateRecords.map((rec) => (
                      <tr
                        key={rec.id}
                        onClick={() => {
                          setSelectedRecord(rec);
                          setSyncFeedback(null);
                        }}
                        className="hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <td className="py-3.5 px-4 font-mono text-xs text-indigo-300 font-semibold">{rec.id}</td>
                        <td className="py-3.5 px-4 text-slate-300 text-xs">{rec.date}</td>
                        <td className="py-3.5 px-4 font-medium text-white">{rec.buyer}</td>
                        <td className="py-3.5 px-4 text-slate-300">
                          <div>{rec.factory}</div>
                          <div className="text-[11px] text-slate-500">{rec.factoryRegion}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-200">{rec.material}</div>
                          <div className="text-[11px] font-mono text-slate-500">{rec.sku}</div>
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-emerald-400">
                          ${rec.netSpend.toLocaleString()}
                        </td>
                        <td className="py-3.5 px-4">
                          {rec.syncedToPublic ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Synced
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-400 border border-slate-700">
                              <Lock className="w-3 h-3" /> Private Only
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-indigo-600 text-xs font-medium text-slate-200 transition-colors">
                            <Eye className="w-3.5 h-3.5" /> Inspect Scan
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </main>
      )}

      {/* ==================================================================== */}
      {/* APP 2: PUBLIC INDEX (OPEN B2B & RESEARCH DIRECTORY)                  */}
      {/* ==================================================================== */}
      {activeApp === 'public' && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          
          {/* Hero / Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                <Globe className="w-6 h-6 text-emerald-600" />
                Public Supply Chain & Research Index
              </h1>
              <p className="text-sm text-slate-600 mt-0.5">
                Verified OEM capabilities, ESG certifications, and student internships. All financials & factory identities are redacted.
              </p>
            </div>
            <button
              onClick={handleDownloadCsv}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm shadow-sm transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download Sanitized Research Dataset (CSV)</span>
            </button>
          </div>

          {/* Search & Filters */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-4">
            <div className="relative">
              <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={publicQuery}
                onChange={(e) => setPublicQuery(e.target.value)}
                placeholder="Search verified suppliers by material, certification, location, or Arabic/English (e.g., قطن, GOTS, Packaging)..."
                className="w-full pl-11 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-emerald-500"
              />
              {publicQuery && (
                <button
                  onClick={() => setPublicQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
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
                <option value="All">All Industries</option>
                <option value="Textiles & Apparel">Textiles & Apparel</option>
                <option value="Home & Living">Home & Living</option>
                <option value="Sustainable Packaging">Sustainable Packaging</option>
              </select>

              {/* ESG Certification Filter */}
              <select
                value={certFilter}
                onChange={(e) => setCertFilter(e.target.value)}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 focus:outline-none focus:border-emerald-500"
              >
                <option value="All">All ESG Certifications</option>
                <option value="GOTS">GOTS Organic</option>
                <option value="OEKO-TEX">OEKO-TEX</option>
                <option value="ISO 9001">ISO 9001</option>
                <option value="FSC">FSC Certified</option>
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
                <span>Open Internships Only</span>
              </button>
            </div>
          </div>

          {/* Public Firm Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredPublicFirms.length === 0 ? (
              <div className="col-span-full py-12 text-center bg-white border border-slate-200 rounded-2xl text-slate-500">
                No verified public profiles match your filters.
              </div>
            ) : (
              filteredPublicFirms.map((firm) => (
                <div
                  key={firm.id}
                  onClick={() => {
                    setSelectedFirm(firm);
                    setDossierActionMsg(null);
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
                        <ShieldCheck className="w-3 h-3" /> Private Data Redacted
                      </span>
                    </div>

                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                        Verified Material Capabilities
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
                      <span className="text-slate-500">Monthly Capacity:</span>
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
                      <span className="text-xs text-slate-400">No open internships</span>
                    )}
                    <span className="text-xs font-semibold text-emerald-700 hover:underline">
                      View Public Dossier →
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </main>
      )}

      {/* ==================================================================== */}
      {/* MODAL 1: INSPECT SCAN (SPLIT-SCREEN DATABASE VS PAPER SCAN)          */}
      {/* ==================================================================== */}
      {selectedRecord && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-5xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            
            {/* Modal Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 sticky top-0 bg-slate-900 z-10">
              <div className="flex items-center gap-3">
                <span className="font-mono text-sm font-bold text-indigo-400">{selectedRecord.id}</span>
                <span className="text-slate-500">•</span>
                <span className="text-sm font-semibold text-white">{selectedRecord.buyer}</span>
              </div>
              <button
                onClick={() => setSelectedRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Split-Screen Content */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
              
              {/* LEFT: Structured Database Record */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-400 flex items-center gap-2">
                  <Layers className="w-4 h-4" /> Structured Database Record (Private)
                </h3>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3 text-sm">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-xs text-slate-500">Retail Buyer</div>
                      <div className="font-semibold text-white">{selectedRecord.buyer}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Factory (Confidential)</div>
                      <div className="font-semibold text-amber-300">{selectedRecord.factory}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Unit Cost</div>
                      <div className="font-mono text-slate-200">{selectedRecord.unitCost}</div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Net Spend & Margin</div>
                      <div className="font-semibold text-emerald-400">
                        ${selectedRecord.netSpend.toLocaleString()} ({selectedRecord.margin})
                      </div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-800">
                    <div className="text-xs text-slate-500">Material & SKU</div>
                    <div className="text-slate-200 font-medium">{selectedRecord.material}</div>
                    <div className="text-xs font-mono text-slate-400 mt-0.5">{selectedRecord.sku} • Capacity: {selectedRecord.capacity}</div>
                  </div>
                  <div className="pt-2 border-t border-slate-800">
                    <div className="text-xs text-slate-500 mb-1.5">Bilingual Search Tags</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(selectedRecord.tags || []).map((tag, i) => (
                        <span key={i} className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-xs">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Sync Redacted Capabilities Action */}
                <div className="pt-2">
                  <button
                    onClick={() => handleSyncToPublic(selectedRecord)}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>Sync Redacted Capabilities to Public Index</span>
                  </button>
                </div>

                {/* Redaction Breakdown Feedback */}
                {syncFeedback && (
                  <div className="bg-slate-950 border border-emerald-500/40 rounded-xl p-4 space-y-3 text-xs">
                    <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      Safely Synced "{syncFeedback.firmName}" to APP 2!
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-red-950/30 border border-red-900/50 rounded-lg p-2.5">
                        <div className="font-bold text-red-400 mb-1">STRIPPED (Kept Private):</div>
                        <ul className="space-y-0.5 text-red-200/80">
                          {syncFeedback.stripped.map((item, idx) => (
                            <li key={idx}>• {item}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-emerald-950/30 border border-emerald-900/50 rounded-lg p-2.5">
                        <div className="font-bold text-emerald-400 mb-1">PUBLISHED (To APP 2):</div>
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

              {/* RIGHT: Original Paper Scan Mockup */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                  <FileText className="w-4 h-4" /> Original Physical Paper Scan (OCR Source)
                </h3>
                <div className="bg-amber-50 text-slate-900 rounded-xl p-6 border-2 border-amber-200/80 shadow-inner font-serif relative overflow-hidden">
                  {/* Archival Stamp */}
                  <div className="absolute top-4 right-4 border-2 border-red-700/70 text-red-700/80 px-2.5 py-1 rounded text-[10px] font-sans font-bold uppercase tracking-widest rotate-6">
                    CUSTOMS CLEARED • ARCHIVED
                  </div>

                  <div className="border-b-2 border-slate-300 pb-3 mb-4">
                    <div className="text-xs font-sans uppercase tracking-widest text-slate-500">Commercial Invoice & Spec Sheet</div>
                    <div className="text-xl font-bold mt-1">{selectedRecord.firmName}</div>
                    <div className="text-xs font-sans text-slate-600">{selectedRecord.firmLocation}</div>
                  </div>

                  <div className="space-y-2 text-xs font-sans">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Invoice Ref:</span>
                      <span className="font-mono font-bold">{selectedRecord.id}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Date:</span>
                      <span>{selectedRecord.date}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Supplier Factory:</span>
                      <span className="bg-yellow-200/70 px-1 font-semibold">{selectedRecord.factory}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Material:</span>
                      <span className="bg-yellow-200/70 px-1 font-semibold">{selectedRecord.material}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Total Net Amount:</span>
                      <span className="font-bold">${selectedRecord.netSpend.toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Handwritten / OCR Extracted Note */}
                  <div className="mt-5 pt-3 border-t border-dashed border-slate-400">
                    <div className="text-[11px] font-sans font-bold text-slate-500 uppercase mb-1">
                      Handwritten & OCR Extracted Notes:
                    </div>
                    <p className="text-sm italic text-blue-900 bg-blue-100/50 p-2.5 rounded border border-blue-200">
                      "{selectedRecord.ocrNotes}"
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL 2: PUBLIC DOSSIER (APP 2)                                      */}
      {/* ==================================================================== */}
      {selectedFirm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50">
              <div>
                <h3 className="font-bold text-lg text-slate-900">{selectedFirm.firmName}</h3>
                <p className="text-xs text-slate-500">{selectedFirm.location} • {selectedFirm.industry}</p>
              </div>
              <button
                onClick={() => setSelectedFirm(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-sm">
              <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Verified Profile: Underlying factory identities, unit pricing, and buyer contracts are redacted.</span>
              </div>

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">Material Capabilities</div>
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
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Monthly Capacity</div>
                  <div className="font-semibold text-slate-900">{selectedFirm.monthlyCapacity}</div>
                </div>
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1">Certifications</div>
                  <div className="font-semibold text-slate-900">{selectedFirm.certifications.join(', ')}</div>
                </div>
              </div>

              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">Open Student Internships</div>
                {selectedFirm.openInternships.length > 0 ? (
                  <ul className="space-y-1 text-slate-700">
                    {selectedFirm.openInternships.map((role, idx) => (
                      <li key={idx} className="flex items-center gap-2">
                        <GraduationCap className="w-4 h-4 text-emerald-600" /> {role}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-400 text-xs">No active internship openings at this time.</p>
                )}
              </div>

              {/* Interactive Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-3 pt-2">
                <button
                  onClick={() => setDossierActionMsg(`Quote request sent to ${selectedFirm.firmName} via TwinVault Brokerage.`)}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>Request Quote</span>
                </button>
                {selectedFirm.openInternships.length > 0 && (
                  <button
                    onClick={() => setDossierActionMsg(`Internship application submitted to ${selectedFirm.firmName} HR.`)}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    <GraduationCap className="w-4 h-4" />
                    <span>Apply for Internship</span>
                  </button>
                )}
              </div>

              {dossierActionMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{dossierActionMsg}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}