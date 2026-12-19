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
    .replace(/[ـ]/g, '')                   // Remove Tatweel
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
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
export function matchesBilingualQuery(searchableText, query) {
  if (!query || !query.trim()) return true;
  const normText = normalizeArabic(searchableText);
  const normQuery = normalizeArabic(query);
  if (normText.includes(normQuery)) return true;

  // Match mixed-language and multi-word searches token by token. Every query
  // token must be represented directly or by one of its bilingual aliases.
  const tokens = normQuery.split(/[\s,،;؛/]+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => {
    if (normText.includes(token)) return true;
    const group = BILINGUAL_ALIASES.find((terms) =>
      terms.map(normalizeArabic).some((term) => term === token || term.includes(token) || token.includes(term))
    );
    return Boolean(group && group.map(normalizeArabic).some((term) => normText.includes(term)));
  });
}

export function matchesLoadedInvoiceQuery(record, query) {
  const lineDescriptions = Array.isArray(record.lineItems)
    ? record.lineItems.map(line => typeof line?.description === 'string' ? line.description : '')
    : [];
  const searchable = [
    record.id, record.buyer, record.factory, record.factoryRegion,
    record.material, record.sku, record.firmName, record.ocrNotes,
    ...(record.tags || []),
    ...lineDescriptions,
  ].join(' ');
  return matchesBilingualQuery(searchable, query);
}
