# Public Index contact

The dossier includes draft templates for business or investment inquiries, internships,
and jobs. Sample profiles never have recipients. Visitors may preview or copy a template
without an email account or opening an email application. Locally previewed private
records never gain a contact channel, even when their company name matches a sample.

For a future **published** listing, only populate `publicContacts` from the company's
explicit, documented permission to publish a specific business mailbox for a specific
purpose. Never derive a contact from an invoice, private workspace, or scraped address.

```js
{
  publicationStatus: 'published',
  publicContacts: {
    business: { email: 'partnerships@example.com', approvedForPublic: true },
    internship: { email: 'internships@example.com', approvedForPublic: true },
    job: { email: 'careers@example.com', approvedForPublic: true },
  },
}
```

The addresses above are examples, not live contacts. Available purposes are independently
gated. Without approval, omit the address entirely from the public payload. Removing a
company's public permission must also remove the address from that payload.

The optional email link only opens a draft in the visitor's own email app. TwinVault
does not collect applicant information, store or forward messages, attach résumés,
send email, or track delivery. Public listings and real opt-in recipients still
need a verified publishing process before activation.
