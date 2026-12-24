import { useState } from 'react';
import { Mail } from 'lucide-react';
import { PUBLIC_CONTACT_PURPOSES, publicContactDraft, publicContactLabel } from '../lib/publicContact.js';

export default function PublicCompanyContact({ listing, language }) {
  const [selection, setSelection] = useState('');
  const [copyStatus, setCopyStatus] = useState(null);
  const t = (en, ar) => language === 'ar' ? ar : en;
  const available = PUBLIC_CONTACT_PURPOSES.filter((kind) => publicContactDraft(listing, kind, language));
  const purpose = available.includes(selection) ? selection : available[0];
  const draft = publicContactDraft(listing, purpose, language);

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draft.subject + '\n\n' + draft.body);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  }

  return (
    <section className="space-y-3 border-t border-slate-200 pt-4" aria-labelledby="public-contact-title">
      <h4 id="public-contact-title" className="flex items-center gap-2 font-semibold text-slate-900">
        <Mail aria-hidden="true" className="size-4 text-emerald-600" />
        {t('Contact this company', 'التواصل مع هذه الشركة')}
      </h4>
      {!draft ? (
        <p className="text-xs text-slate-600">
          {t('This listing has no approved public contact details.', 'لا تتوفر بيانات تواصل عامة معتمدة لهذا الملف.')}
        </p>
      ) : (
        <>
          <p className="text-xs text-slate-600">
            {draft.href
              ? t('Choose a reason and open a draft in your email app. TwinVault does not send or store your message.', 'اختر سبب التواصل وافتح مسودة في تطبيق البريد. لا يرسل TwinVault رسالتك ولا يخزنها.')
              : t('Sample listing only. You can preview or copy a draft, but there’s no recipient and nothing is sent.', 'هذا ملف تجريبي فقط. يمكنك معاينة مسودة أو نسخها، لكن لا يوجد مستلم ولن تُرسل أي رسالة.')}
          </p>
          <label htmlFor="public-contact-purpose" className="block space-y-1">
            <span className="block text-xs font-semibold text-slate-700">{t('Reason for reaching out', 'سبب التواصل')}</span>
            <select
              id="public-contact-purpose"
              value={purpose}
              onChange={(event) => { setSelection(event.target.value); setCopyStatus(null); }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
            >
              {available.map((kind) => <option key={kind} value={kind}>{publicContactLabel(kind, language)}</option>)}
            </select>
          </label>
          <details className="rounded-lg border border-slate-200 px-3 py-2 text-slate-800">
            <summary className="cursor-pointer text-sm font-semibold">{t('Preview email draft', 'معاينة مسودة البريد')}</summary>
            <div className="mt-2 space-y-2">
              <p className="font-semibold break-words">{draft.subject}</p>
              <p className="whitespace-pre-wrap break-words text-sm">{draft.body}</p>
            </div>
          </details>
          <div className="flex flex-wrap gap-2">
            {draft.href && (
              <a className="rounded-lg bg-emerald-700 px-4 py-2.5 font-semibold text-white hover:bg-emerald-800" href={draft.href}>
                {t('Open email draft', 'فتح مسودة البريد')}
              </a>
            )}
            <button
              type="button"
              className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-100"
              onClick={copyDraft}
            >
              {t('Copy draft', 'نسخ المسودة')}
            </button>
          </div>
          <p role="status" className="text-xs text-slate-600">
            {copyStatus === 'copied' && t('Copied. Nothing was sent.', 'تم النسخ. لم تُرسل أي رسالة.')}
            {copyStatus === 'manual' && t('Clipboard unavailable. Open the preview and select the text to copy it.', 'الحافظة غير متاحة. افتح المعاينة وحدد النص لنسخه.')}
          </p>
        </>
      )}
    </section>
  );
}
