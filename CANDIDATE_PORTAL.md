# Candidate Portal Integration

The candidate portal is a **separate front end** (deployed at
`https://hrms-candidate-portal.vercel.app`) that talks to this backend. It is not
built from this repo — everything the portal needs from the API is specified
here, and [the prompt at the end](#prompt-for-building-the-portal-ui) is written
to be pasted straight into whatever builds that UI.

The backend also ships a built-in, server-rendered fallback page at
`GET /api/v1/onboard-portal`. It is used only when `CANDIDATE_PORTAL_URL` is
unset. Both front ends drive the identical API.

---

## Authentication model

There are no candidate user accounts. A candidate has:

- **Login ID** — the record's `onboardingRef`, e.g. `OBN-20260818-A3F91C`
- **Password** — 12 random characters, generated when HR creates the record

Both are emailed once, by the welcome email. Only the bcrypt hash is stored, so
the plaintext is unrecoverable — a *Resend* from HR mints a new password and
invalidates the old one.

Signing in exchanges the credentials for an **opaque link token**. Every
subsequent call carries that token in the path. The token resolves to exactly
one onboarding record, which is the entire authorization scope — there is no JWT
and no session cookie, so **nothing needs `credentials: 'include'`**.

Store the token in memory or `sessionStorage`. Do not put it in the URL bar or
`localStorage`: it grants access to the candidate's own submission for up to
`ONBOARDING_TOKEN_EXPIRY_DAYS` (default 7).

---

## Environment

Set on the **backend** deployment:

| Variable | Value | Why |
| --- | --- | --- |
| `CANDIDATE_PORTAL_URL` | `https://hrms-candidate-portal.vercel.app` | Welcome email links to `<this>/login`; its origin is auto-added to CORS |
| `CORS_ORIGINS` | your HR app origin(s) | **Blank means all origins are allowed.** Once set, the portal origin is folded in automatically |
| `PUBLIC_BASE_URL` | the API's own URL | Only used for the built-in fallback page |

Set on the **portal** deployment: the API base URL, e.g.
`VITE_API_BASE=https://<your-api-host>/api/v1`.

---

## API

Base path `/api/v1`. All bodies are JSON except the document upload.

### 1. Sign in

```http
POST /api/v1/onboard-portal/login
Content-Type: application/json

{ "loginId": "OBN-20260818-A3F91C", "password": "kR7mQp2xTvBn" }
```

`200` → `{ "token": "<opaque>", "name": "Priya" }`

`401` → `{ "message": "Incorrect Login ID or password. Please check your welcome email." }`

Every failure returns the same message on purpose — the portal must not become a
way to discover who the company is hiring. Show it verbatim.

After 8 failed attempts the record locks for 15 minutes and the message becomes
`"Too many failed attempts. Please try again in N minute(s)."`. The endpoint is
also rate-limited to 10 requests/minute per IP; a `429` should be shown as
"too many attempts, please wait a minute".

`loginId` is trimmed and upper-cased server-side, so casing does not matter.

### 2. Load the form

```http
GET /api/v1/onboard-notify/public/{token}/data
```

```jsonc
{
  "record": {
    "onboardingRef": "OBN-20260818-A3F91C",
    "tempName": "Priya Raghavan",
    "firstName": "Priya",
    "lastName": "Raghavan",
    "employeeType": "fresher",          // or "experienced"
    "expectedJoiningDate": "2026-09-01",
    "department": "Engineering",
    "designation": "Software Engineer"
  },
  "response": {                          // null until something is saved
    "personalDetails": { },
    "contactInfo": { },
    "emergencyContact": { },
    "education": { },
    "bankDetails": { },
    "employmentHistory": null,           // always null for a fresher
    "documents": [
      { "name": "aadhaar.pdf", "category": "aadhaar", "mimeType": "application/pdf",
        "size": 184320, "uploadedAt": "2026-08-18T09:12:44.000Z" }
    ]
  },
  "requirements": {                      // ← RENDER THE FORM FROM THIS
    "sections": [
      { "key": "personalDetails", "label": "Personal Details",
        "fields": [ { "key": "dateOfBirth", "label": "Date of Birth", "required": true } ] }
    ],
    "documents": [
      { "category": "photo", "label": "Passport-size photograph", "required": true }
    ]
  },
  "status": "form_in_progress",
  "editable": true
}
```

**Build the form from `requirements`, do not hardcode a copy of it.** The server
validates against the same list, so a hardcoded form that drifts will refuse
submissions for fields the candidate was never shown. `requirements` already
excludes the employment section for freshers.

When `editable` is `false` the form has been submitted — render it read-only with
the current `status`.

Note the side effect: loading this endpoint advances `invitation_sent` →
`link_opened` → `form_in_progress`. That is intended.

### 3. Check what is still missing (optional, no writes)

```http
POST /api/v1/onboard-notify/public/{token}/validate
```

Body is identical to submit. Returns the verdict without saving anything:

```jsonc
{
  "complete": false,
  "problems": ["Bank Details: IFSC Code must look like HDFC0001234"],
  "missingFields": [ { "section": "education", "sectionLabel": "Education",
                       "field": "institution", "label": "Institution" } ],
  "invalidFields": [ { "section": "bankDetails", "sectionLabel": "Bank Details",
                       "field": "ifsc", "label": "IFSC Code",
                       "message": "must look like HDFC0001234" } ],
  "missingDocuments": [ { "category": "pan", "label": "PAN card" } ]
}
```

Use it to drive a per-step "what's left" indicator. `missingFields`/`invalidFields`
carry `section` + `field`, so errors can be attached to the right input.

### 4. Upload a document

```http
POST /api/v1/onboard-notify/public/{token}/documents
Content-Type: multipart/form-data

file:     <binary>
category: aadhaar
```

Returns the full document list. Upload one file per request.

- Accepted: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`
- Max 10 MB per file
- Categories: `photo`, `aadhaar`, `pan`, `education_certificate`,
  `experience_certificate`, `relieving_letter`, `payslip`, `employment_proof`,
  `other`
- Uploads **append**. A category can hold several files (experienced hires are
  asked for three payslips). There is no delete endpoint.

### 5. Submit

```http
POST /api/v1/onboard-notify/public/{token}/submit
Content-Type: application/json

{
  "personalDetails":   { "dateOfBirth": "1999-04-12", "gender": "female", "maritalStatus": "single", "fatherName": "..." },
  "contactInfo":       { "currentAddress": "...", "permanentAddress": "...", "city": "...", "state": "...", "pincode": "600042" },
  "emergencyContact":  { "name": "...", "relation": "mother", "phone": "9876543210" },
  "education":         { "highestQualification": "B.E.", "institution": "...", "yearOfPassing": "2021" },
  "bankDetails":       { "accountHolderName": "...", "bankName": "...", "accountNumber": "50100123456789", "ifsc": "HDFC0001234" },
  "employmentHistory": { "previousCompany": "...", "previousDesignation": "...", "totalExperience": "3 years", "noticePeriod": "60 days" }
}
```

All six keys must be **present objects** — send `{}` rather than omitting one, or
the request is rejected by DTO validation before it reaches the completeness
check. `employmentHistory` is required for `experienced` and ignored for
`fresher`.

The request is rejected wholesale unless every required field is filled, every
supplied value passes its format check, and every required document is on file.

`400` → the same shape as `/validate`, plus a `message`:

```jsonc
{
  "message": "Your onboarding form is not complete yet. Please fix the items listed and submit again.",
  "problems": ["Personal Details: Date of Birth is required"],
  "missingFields": [ ], "invalidFields": [ ], "missingDocuments": [ ]
}
```

`200` → the same payload as `/data`, now with `status: "submitted"` and
`editable: false`. Show a confirmation screen; do not re-enable the form.

Also possible: `400 "This onboarding form has already been submitted and can no
longer be edited."` (someone submitted in another tab), and
`500 "We could not save your submission completely. Nothing has been sent to HR
— please try submitting again."` — retryable, the record is left editable.

### Format rules enforced server-side

| Field | Rule |
| --- | --- |
| `dateOfBirth` | a real date, in the past, 15–100 years ago |
| `pincode` | 6 digits, no leading zero |
| `phone`, `alternateMobile` | 10 digits; `+91`, spaces, dashes, brackets are tolerated |
| `accountNumber` | 9–18 digits |
| `ifsc` | `AAAA0XXXXXX` — 4 letters, `0`, 6 alphanumerics |
| `yearOfPassing` | 1950 … current year + 6 |

---

## What happens on a successful submit

1. The payload is validated **before** anything is written.
2. `onboarding_form_responses` is upserted (one row per candidate, reused across
   change-request rounds) with `submittedAt`.
3. The row is **read back and re-validated**. If any section or document did not
   persist, the record's status is left untouched, nothing is sent to HR, and the
   candidate gets a retryable error. HR is never told a submission is ready when
   it is not.
4. `onboarding_records.status` → `submitted`.
5. A PDF sheet of the whole submission is generated and uploaded to Supabase
   Storage; its path is stored on `onboarding_form_responses.submissionPdfPath`.
6. The HR user who created the record (`createdById`) gets **one notification**:
   in-app, plus push if they have a device token, plus email with the full
   submission inline and the PDF attached.
7. An audit-log entry is written.

Steps 5–7 are best-effort — a mail or storage outage cannot fail a submission
that is already committed.

HR can re-fetch the sheet at any time:
`GET /api/v1/onboard-notify/{id}/submission-pdf` (JWT, HR/Admin) returns a
10-minute signed URL. It regenerates the PDF if the row has none.

### Tables involved

| Table | Written when |
| --- | --- |
| `onboarding_records` | HR creates the candidate; every status transition |
| `onboarding_form_responses` | Each document upload; the submit (upserted in place) |
| `onboarding_reviews` | HR approves or requests changes — append-only history |
| `onboarding_forwards` | HR forwards an approved record to payroll/IT/admin/manager |

The last two are HR-side actions after submission; the portal never writes them.

---

## Prompt for building the portal UI

Paste this into whatever builds the portal front end.

> Build a candidate onboarding portal as a single-page app. API base URL comes
> from an env var `VITE_API_BASE` (example: `https://api.example.com/api/v1`).
> All requests are plain JSON with **no cookies and no Authorization header** —
> do not send `credentials: 'include'`.
>
> **Screen 1 — Login (`/login`).** Two fields: "Login ID" (placeholder
> `OBN-20260818-A3F91C`) and "Password", plus a note reading "Use the Login ID
> and password from your welcome email." Submit to
> `POST {API}/onboard-portal/login` with `{ loginId, password }`. On success you
> get `{ token, name }` — keep `token` in memory/sessionStorage and go to the
> form. On any error display the server's `message` field verbatim, unchanged.
> On HTTP 429 show "Too many attempts. Please wait a minute and try again."
>
> **Screen 2 — Onboarding form.** On mount, `GET {API}/onboard-notify/public/{token}/data`.
> The response contains `requirements.sections` (each with `key`, `label`, and
> `fields[{key,label,required}]`) and `requirements.documents`
> (`[{category,label,required}]`). **Render the form dynamically from
> `requirements` — do not hardcode the field list.** Prefill every input from
> `response[section.key][field.key]` when present. If `editable` is false, render
> everything read-only with a banner showing `status` and stop.
>
> Present it as a wizard: one step per section, then a documents step, then a
> review-and-submit step. Show a progress indicator. Use sensible input types
> (date picker for `dateOfBirth`, textarea for the address fields, numeric for
> `pincode`/`accountNumber`, tel for phone fields).
>
> **Documents step.** One upload control per entry in `requirements.documents`,
> labelled with `label`. Upload immediately on file selection via
> `POST {API}/onboard-notify/public/{token}/documents` as `multipart/form-data`
> with fields `file` and `category`. Accept only `.jpg .jpeg .png .webp .pdf`,
> max 10 MB, and validate both client-side before uploading. The response is the
> updated document list — re-render from it. Uploads append, and there is no
> delete endpoint, so warn before uploading a replacement. Show a per-file
> progress state.
>
> **Review step.** Before enabling Submit, call
> `POST {API}/onboard-notify/public/{token}/validate` with the full body below.
> It writes nothing and returns `{ complete, problems, missingFields,
> invalidFields, missingDocuments }`. Use `missingFields`/`invalidFields`
> (each carries `section` + `field`) to mark the offending inputs and let the
> user jump back to that step. List `problems` as human-readable text.
>
> **Submit.** `POST {API}/onboard-notify/public/{token}/submit` with:
> `{ personalDetails, contactInfo, emergencyContact, education, bankDetails, employmentHistory }`
> — all six keys must be present objects; send `{}` for any section the
> candidate has no data for. Include `employmentHistory` only when
> `record.employeeType === "experienced"` (send `{}` otherwise).
> A `400` returns the same validation shape as `/validate`, plus `message` —
> render those errors inline. On `200`, show a confirmation screen: "Thanks,
> {firstName} — your onboarding details have been submitted. Our HR team will
> review them and get back to you." Do not let the form be resubmitted.
>
> **Client-side validation, matching the server exactly:** date of birth must be
> a real past date between 15 and 100 years ago; PIN code is 6 digits and cannot
> start with 0; phone numbers are 10 digits (tolerate `+91`, spaces, dashes and
> brackets); bank account number is 9–18 digits; IFSC matches
> `/^[A-Z]{4}0[A-Z0-9]{6}$/` (upper-case it as the user types); year of passing
> is between 1950 and the current year + 6.
>
> **Look and feel:** clean, professional, mobile-first — most candidates open
> this on a phone. Accessible labels on every input, visible focus rings, errors
> announced to screen readers. Handle network failure and token expiry by
> returning to the login screen with "Your session has expired. Please sign in
> again with the details from your welcome email."
>
> Never display the password after login, never log the token, and never put the
> token in the URL.
