const PURPOSES = {
  business: {
    label: ['Business or investment inquiry', 'استفسار تجاري أو استثماري'],
    subject: ['Business inquiry', 'استفسار تجاري'],
    body: [
      'I’m reaching out about [partnership, supply agreement, or investment opportunity].\n\nA short introduction: [who you are and what you’re looking for].\n\nWho would be the best person to speak with?',
      'أتواصل بشأن [شراكة أو اتفاق توريد أو فرصة استثمارية].\n\nنبذة مختصرة: [عرّف بنفسك واذكر ما تبحث عنه].\n\nمن الشخص المناسب للتحدث معه؟',
    ],
  },
  internship: {
    label: ['Internship inquiry', 'استفسار عن تدريب'],
    subject: ['Internship inquiry', 'استفسار عن تدريب'],
    body: [
      'I’m a [year and field of study] student interested in [internship or team]. My availability is [dates].\n\nCould you let me know how to apply?',
      'أنا طالب في [السنة والتخصص] ومهتم بـ[فرصة التدريب أو الفريق]. أنا متاح في [التواريخ].\n\nهل يمكنكم إخباري بطريقة التقديم؟',
    ],
  },
  job: {
    label: ['Job inquiry', 'استفسار عن وظيفة'],
    subject: ['Job inquiry', 'استفسار عن وظيفة'],
    body: [
      'I’m interested in opportunities in [role or team]. My relevant experience includes [brief summary].\n\nCould you point me to your application process or careers page?',
      'أنا مهتم بفرص العمل في [الوظيفة أو الفريق]. تشمل خبرتي ذات الصلة [نبذة مختصرة].\n\nهل يمكنكم إرشادي إلى طريقة التقديم أو صفحة الوظائف؟',
    ],
  },
};

export const PUBLIC_CONTACT_PURPOSES = Object.keys(PURPOSES);

// Only simple, single mailboxes are supported. Never interpret listing data as a URI.
const MAILBOX = /^([A-Z0-9_-]+(?:[.+][A-Z0-9_-]+)*)@([A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)+)$/i;

export function publicContactLabel(purpose, language) {
  return Object.hasOwn(PURPOSES, purpose) ? PURPOSES[purpose].label[language === 'ar' ? 1 : 0] : '';
}

export function publicContactDraft(listing, purpose, language) {
  if (!listing || !Object.hasOwn(PURPOSES, purpose)) return null;
  const sample = listing.publicationStatus === 'sample';
  const contact = Object.hasOwn(listing.publicContacts ?? {}, purpose) ? listing.publicContacts[purpose] : null;
  const email = typeof contact?.email === 'string' ? contact.email : '';
  const mailbox = listing.publicationStatus === 'published' && contact?.approvedForPublic === true
    && email.length <= 254 && !Array.from(email).some(char => char.charCodeAt(0) < 33 || char.charCodeAt(0) === 127) ? MAILBOX.exec(email) : null;
  if (!sample && !mailbox) return null;

  const index = language === 'ar' ? 1 : 0;
  const template = PURPOSES[purpose];
  const name = String(listing.firmName ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 150);
  const subject = name ? [template.subject[index], name].join(': ') : template.subject[index];
  const body = [index ? 'السلام عليكم،' : 'Hello,', template.body[index], index ? 'مع الشكر،\n[اسمك]' : 'Thank you,\n[Your name]'].join('\n\n');
  // mailto opens the visitor's draft. No message is submitted by TwinVault.
  const href = mailbox
    ? 'mailto:' + encodeURIComponent(mailbox[1]) + '@' + mailbox[2]
      + '?subject=' + encodeURIComponent(subject.toWellFormed()) + '&body=' + encodeURIComponent(body.replace(/\n/g, '\r\n'))
    : null;
  return { subject, body, href };
}
