# LoanNest – Personal Loan Demo (GA4 + GTM practice)

A fully static, fictional personal-loan website for practising **Google Tag Manager** and **GA4** tracking, including a tracked **same-origin iframe** application flow. Plain HTML5, CSS3 and vanilla JavaScript – no frameworks, no build step, no backend. **All data is fictional; nothing is stored or transmitted anywhere.**

```
personal-loan-demo/
├── index.html          Landing page, calculator, FAQ, iframe host (primary GTM location)
├── application.html    7-step application, loaded inside the iframe
├── success.html        Confirmation page (reads non-personal data from sessionStorage)
├── funnel.html         Funnel analytics dashboard with dummy data (js/funnel.js)
├── css/style.css
├── js/
│   ├── tracking.js     Shared dataLayer + postMessage + campaign + debug panel
│   ├── main.js         Landing / success page behaviour
│   └── application.js  Multi-step form, validation, status simulator, test scenarios
└── README.md
```

## Run locally

The iframe tracking needs a real origin, so **do not open the files with `file://`** (the page shows a red warning if you do). Any static server works:

```bash
cd personal-loan-demo
python -m http.server 8080      # then open http://localhost:8080
# or: npx serve .   |   VS Code "Live Server"
```

## Deploy

**Netlify:** drag the `personal-loan-demo` folder onto https://app.netlify.com/drop (or connect a repo, leave *Build command* empty and set *Publish directory* to the folder).

**GitHub Pages:** push the folder contents to a repo → *Settings → Pages → Deploy from a branch* → `main` / `(root)`. All paths are relative, so project sub-paths (`/repo-name/`) work.

Because the iframe uses the page's own origin as the explicit `postMessage` target, no origin configuration is needed on either host. If you ever host the iframe elsewhere, set `PARENT_ORIGIN_OVERRIDE` at the top of `js/tracking.js`.

## Install GTM (manual)

Each of `index.html` and `success.html` contains the standard GTM snippet **commented out**, with the placeholder `GTM-XXXXXXX`:

1. Replace `GTM-XXXXXXX` with your container ID (head snippet **and** `<noscript>` snippet).
2. Remove the surrounding `<!--` / `-->` markers.
3. `application.html` intentionally has **no** GTM – the parent page is the primary tracking location.

`window.dataLayer = window.dataLayer || []` is initialised *before* the GTM snippet. No GA4 Measurement ID appears anywhere in the code; configure GA4 in GTM.

### Suggested GTM setup
1. **GA4 Configuration/Google tag** – your Measurement ID, trigger *Initialization – All Pages*.
2. **One Custom Event trigger per event** (or a regex trigger) – Event name equals the name in the table below.
3. **GA4 Event tags** – one per event, event name = `{{Event}}`, with the parameters below mapped from **Data Layer Variables** (`form_type`, `step_name`, `loan_amount_range`, `employment_type`, `loan_tenure`, `application_status`, `method`, `error_field`, `error_type`).
4. In GA4 *Admin → Custom definitions* register the parameters as event-scoped custom dimensions.
5. Mark `generate_lead` (and optionally `sign_up`) as key events.
6. Use GTM **Preview** on your deployed URL; the iframe pushes appear in the parent page's data layer.

## Events

| Event | Fires when | Source |
|---|---|---|
| `iframe_view` | Iframe actually becomes visible (IntersectionObserver), once per page load | parent |
| `application_start` | First real interaction with the first form field | iframe |
| `otp_requested` | OTP request succeeds (also on resend) | iframe |
| `otp_verified` | Correct OTP (`123456`) accepted | iframe |
| `sign_up` | Registration completes right after OTP verification (`method: mobile_otp`) | iframe |
| `personal_details_completed` | Step 3 passes validation | iframe |
| `employment_details_completed` | Step 4 passes validation | iframe |
| `loan_details_completed` | Step 5 passes validation | iframe |
| `generate_lead` | Application submitted successfully | iframe |
| `loan_approved` | Status changed to *Approved* | iframe |
| `loan_disbursed` | Status changed to *Disbursed* | iframe |
| `form_error` | A validation error is shown (`error_field`, `error_type` only) | iframe |
| `application_exit` | Started but unsubmitted application is abandoned (page hide, **Close** button, or the abandonment scenario) | iframe |

Parameters (all non-identifying, enum/range based): `form_type` (`personal_loan`), `step_name`, `loan_amount_range` (`10k-25k`, `25k-50k`, `50k-1L`, `1L-2L`, `2L-5L`), `employment_type`, `loan_tenure` (months, number), `application_status`, plus `method`, `error_field`, `error_type`.

`rejected`, `under_review` and `submitted` statuses change the UI but have no event of their own because they are not in the spec. To add e.g. `loan_rejected`, add it to `ALLOWED_EVENTS` and `ONCE` in `js/tracking.js` and call `track('loan_rejected', …)` from `setStatus()` in `js/application.js`.

## How iframe tracking works

```
application.html (iframe)                         index.html (parent, GTM)
 track('generate_lead', …)
  ├─ allow-list event name
  ├─ strip params not on the allow-list / not matching a strict pattern
  ├─ duplicate check (once-per-application key)
  └─ window.parent.postMessage(msg, <explicit origin>) ─►  message listener
                                                          ├─ event.origin === explicit origin
                                                          ├─ event.source === the iframe's window
                                                          ├─ message shape + id replay check
                                                          ├─ allow-list + sanitise again
                                                          ├─ duplicate check again
                                                          └─ window.dataLayer.push({event, …})
```

* Origin is explicit (never `*`) in both directions.
* **No personal data can reach the dataLayer**: parameter values are validated against fixed enums / ranges; free-text (names, phone, OTP, DOB, employer) is not an allowed parameter, and any string with 6+ digits or an `@` is rejected. Personal values stay in memory inside the iframe.
* The debug panel logs live in memory only and are never pushed.

## Developer debug panel

Bottom-right **Event Debugger** (collapsed by default). Shows event name, timestamp, parameters, current application step, source and whether the push succeeded (blocked duplicates / invalid events appear in red). Buttons: **Clear Events**, **Reset session** (clears duplicate memory and reloads the iframe), **Apply test UTMs**. Disable with `?debug=0` – and remove it before using this pattern in production.

### Test scenarios (one click each)
Successful registration · Invalid OTP · Form validation errors · Application abandonment · Successful submission · Application approval · Application rejection · Loan disbursement. They open the iframe if needed and drive the real form, so the real events fire.

Manual testing: use the **Fill test data** links inside the form, mobile e.g. `9000000001`, OTP `123456`, and the status buttons on step 7.

## Funnel dashboard (dummy data)

`funnel.html` shows a fictional funnel: landing visit → iframe view → application start → OTP requested → OTP verified → personal → employment → loan details → submitted, then the approval funnel (submitted → under review → approved → disbursed, with rejection and non-disbursal reasons). It includes per-stage users, drop-off counts and %, average time per stage, top reasons users left, KPI cards, a traffic-source filter and a 7/30/90-day filter. Numbers come from fixed rates in `js/funnel.js` – edit them freely. Use it as a target when rebuilding the same funnel in GA4 *Explore → Funnel exploration* with the real events this site pushes.

## Campaign tracking

`?utm_source=google&utm_medium=cpc&utm_campaign=personal_loan_demo&utm_content=hero_cta` (and `utm_term`) are saved in `sessionStorage`, appended to every internal link and passed to the iframe URL. For development you may add test click IDs such as `gclid=TEST_gclid_dev_only` (also `gbraid`, `wbraid`); the site never generates click IDs itself. GA4/GTM read the UTMs from the page URL as usual.

## Notes
* Dedupe: milestone events fire once per application attempt; `form_error` is de-duplicated per step/field/type within 1.5 s. Use **Reset session** or restart the application to test again.
* `application_exit` is sent best-effort on `pagehide`; browsers may not deliver it when a tab is closed abruptly.
* Not a real lender; "LoanNest" is a fictional brand.
