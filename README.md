# BriefReady

**Clearer project beginnings.** BriefReady helps clients and freelancers agree on what a project actually is *before* work starts, so a request like "Build a modern website quickly" doesn't turn into two people expecting two different results.

- **Live demo:** https://briefready1.netlify.app/
- **Backend API:** **[FILL IN: Render URL, e.g. https://briefready-api.onrender.com]**
- **Event:** **[FILL IN: CodeAstra India 2026 / CodeCrafters India 2026]** · **Round 2: The Build**
- **Team:** **[FILL IN: team name]**

> **Note for judges:** if the backend runs on a free hosting plan, the first request after a period of inactivity can take up to a minute while the server wakes up. Please wait for the first page to load, then everything runs at normal speed.

> **Search this file for `FILL IN`** before submitting. Every item marked that way needs your real details.

---

## Table of contents

1. [The problem](#the-problem)
2. [What BriefReady does](#what-briefready-does)
3. [Try it in 3 minutes](#try-it-in-3-minutes)
4. [Features](#features)
5. [Architecture](#architecture)
6. [Technology stack](#technology-stack)
7. [Main technical decisions](#main-technical-decisions)
8. [APIs, AI models, datasets, libraries and services used](#apis-ai-models-datasets-libraries-and-services-used)
9. [Our three improvements](#our-three-improvements)
10. [Privacy, security and responsible design](#privacy-security-and-responsible-design)
11. [Testing and user feedback](#testing-and-user-feedback)
12. [Run it locally](#run-it-locally)
13. [Repository structure](#repository-structure)
14. [Team and contributions](#team-and-contributions)
15. [Known limitations and roadmap](#known-limitations-and-roadmap)
16. [AI and tool disclosure](#ai-and-tool-disclosure)

---

## The problem

Freelancers and small teams receive project requests by chat or email. A request often leaves out the pages, features, content, deadline or definition of done. When the builder guesses, the client and builder expect different results, which leads to rework, delays and disputes.

> "Build a modern website quickly." How many pages? What must it do? Who provides the content? What does "modern" mean? What does "quickly" mean?

**Evidence the problem is real**

- Seifried, Kretschmer, Khashabi and Claussen (2024), *What drives project success in online labour markets? A bilateral perspective on freelancers and clients*, Industry and Innovation 31(1), 75-104. A study of 143,435 projects on a freelancing platform. It describes clients and freelancers holding different expectations of the same project, brief job postings leaving obligations unwritten, and freelancer reviews citing poorly defined scope and changing requirements. (Its main tested result concerns monitoring features, not vague briefs, so we use it for the expectation-gap findings.)
- Montgomery et al. (2022), *Empirical research on requirements quality: a systematic mapping study*, Requirements Engineering.
- First-hand case from a team member: requirements were explained in detail on a call, the freelancer asked only for a link and a report, and the delivered project was missing features and differed from what was expected.

The full evidence and sources are in our Round 1 plan: **[FILL IN: link to the Round 1 PDF, or delete this line]**.

## What BriefReady does

BriefReady is a web platform where:

1. A **client** posts a project request publicly.
2. **Freelancers** read it and review it, marking points as **Confirmed**, **Unclear** or **Missing**, with a description of why.
3. Vague wording ("modern", "ASAP") is surfaced so the client can fix the request.
4. Interested freelancers send **private offers**. The client picks one.
5. Once a freelancer is selected, the post is locked so no other freelancer can offer, and both sides confirm the deal.
6. Progress is tracked through a **checkpoint system** until the client confirms the project was received.
7. Both sides can leave a review, and the project moves to History.

The goal throughout is **clarity and clear communication** between client and freelancer.

## Try it in 3 minutes

Open https://briefready1.netlify.app/ and follow this path. You will need two accounts (use two browsers, or one normal and one private window). Any email address works.

| Step | As | Do this |
|---|---|---|
| 1 | Client | Sign up with the **Client** role. Click **Create a project post**. Write a vague request, for example *"Build a modern website quickly"*. |
| 2 | Freelancer | Sign up with the **Freelancer** role. Open the post, click **+ Add review**, choose **Unclear** and explain what is vague. |
| 3 | Freelancer | Click **Offer a deal**. Enter an amount, a message and a deadline. |
| 4 | Client | Open Notifications. Review the private offer and select it. |
| 5 | Freelancer | Open Notifications and confirm the deal. The post is now locked for other freelancers. |
| 6 | Freelancer | Open **Checkpoints** and move the project forward one stage at a time. |
| 7 | Client | When the stage reaches *Project Delivered*, confirm the project was received. |
| 8 | Both | Leave a review. The project appears under **History**. |

**[FILL IN: add demo account logins here if you created any. Do not put real passwords for real accounts.]**

## Features

**Accounts and profiles**
- Sign up and log in as a **client** or a **freelancer** (role is fixed after signup)
- Profile with headline, about, skills, organisation, portfolio link and phone
- Explore people, search, follow and unfollow
- Ratings and reviews on profiles after completed projects

**Projects and review**
- Clients publish project posts with title, description, deadline, tags and up to 4 media files (2 MB each)
- Only the client can edit or delete their own post
- Freelancers review a request as **Confirmed / Unclear / Missing** with a written reason
- Public discussion under each post

**Offers and deals**
- Private offers with amount, message and deadline (a freelancer can offer once per project)
- The client sees every offer and selects one, which locks the post for other freelancers
- The selected freelancer confirms or declines. If they decline, the post reopens and the other offers return
- Late offers on a locked project are rejected

**Checkpoint tracker**
- Deal confirmed → Processing → 50% → 75% → Check for changes → Project Delivered → Project Received
- Only the freelancer moves the project forward, one stage at a time (stages cannot be skipped)
- Only the client can confirm the project was received

**Communication and notifications**
- Notifications for offers, deal updates, follows, reviews and message requests
- Private message requests: the other person must accept before a conversation opens
- One-to-one chat

**AI-powered requirement review** · **[FILL IN: keep this section only if it is built and working. If not, delete it and list it under "Known limitations and roadmap".]**
- AI labels each point of a request as Confirmed, Unclear or Missing and quotes the client's own words
- Code verifies every quoted phrase really exists in the original text
- Editable brief and checklist generated from confirmed details only, with unresolved items marked *To be confirmed*
- Prioritised questions the freelancer can send to the client

## Architecture

```mermaid
flowchart LR
    U[Browser<br/>client or freelancer] -->|HTTPS| F[Frontend<br/>Netlify static site]
    F -->|REST API calls<br/>JSON + login token| B[Backend API<br/>Render]
    B -->|SQL| D[(Database)]
    B -.->|AI review requests<br/>if implemented| A[AI model API]
```

**Request flow for a typical action (offering on a project)**

1. The freelancer clicks **Offer a deal** in the browser.
2. The frontend sends the offer to the backend with the user's login token.
3. The backend checks who the user is, that they are a freelancer, that the project is still open and that they haven't already offered.
4. The backend saves the offer and creates a notification for the client.
5. The frontend shows the result.

**[FILL IN: replace or extend the diagram if your real architecture differs, for example a different database or extra services.]**

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS and JavaScript, hosted on **Netlify** **[FILL IN: add framework if you used one, e.g. React]** |
| Backend | **[FILL IN: e.g. Node.js with Express]**, hosted on **Render** |
| Database | **[FILL IN: e.g. PostgreSQL / Supabase / MongoDB]** |
| Authentication | **[FILL IN: e.g. JWT tokens, password hashing with bcrypt]** |
| AI | **[FILL IN: model and provider, or "not in this round"]** |
| Source control | GitHub |

## Main technical decisions

1. **Separate frontend and backend.** The static frontend (Netlify) talks to a REST API (Render). This lets us deploy and fix each part independently and keeps secrets such as database credentials and API keys on the server, never in the browser.
2. **Server-side rules, not just screen rules.** Who can edit a post, who can offer, who can move a checkpoint and who can confirm receipt are enforced by the backend. Hiding a button in the interface is not security.
3. **One live deal per project.** When a client selects an offer the project locks, so two freelancers can never both be told they got the job. **[FILL IN: if your database enforces this with a unique rule or transaction, say so here.]**
4. **Deals can be declined safely.** If the selected freelancer declines, the project reopens and the other offers return, so a client is never stuck.
5. **Ordered checkpoints.** Stages move forward one step at a time, with the client alone confirming receipt, so the record of progress is trustworthy.
6. **Offers are private.** Only the client who owns a project can see its offers.
7. **Quote verification for AI output** (for the AI review). The AI only *suggests*. Normal code checks that every quoted phrase exists in the original text, and unsupported items are marked *To be confirmed*. **[FILL IN: or delete if the AI review is not in this round.]**
8. **Responsive design.** The interface works on desktop, tablet and phone widths.

## APIs, AI models, datasets, libraries and services used

| Type | Name | Purpose |
|---|---|---|
| Hosting | Netlify | Frontend hosting |
| Hosting | Render | Backend hosting |
| Database | **[FILL IN]** | Data storage |
| AI model / API | **[FILL IN, or "none in this round"]** | Requirement review |
| Libraries | **[FILL IN: list from package.json / requirements.txt]** | **[FILL IN]** |
| Fonts / icons | **[FILL IN: e.g. Google Fonts]** | Interface |
| Datasets | None. All data is created by users. | n/a |
| Templates / boilerplate | **[FILL IN: any starter template used, or "none"]** | n/a |

## Our three improvements

Named in our plan and tracked here.

| # | Improvement | Status |
|---|---|---|
| 1 | **Quote verification:** every Confirmed or Unclear point is checked against the original text | **[FILL IN: Done / In progress / Planned for Round 3]** |
| 2 | **Edge-case handling:** very short, very long and contradictory requests get an honest response instead of invented content | **[FILL IN]** |
| 3 | **Shareable client reply page:** a link where the client can answer questions so answers flow back into the brief | **[FILL IN]** |

## Privacy, security and responsible design

- **Passwords are never stored in plain text.** **[FILL IN: confirm your backend hashes passwords, e.g. with bcrypt. If it does not yet, say "planned" instead.]**
- **Role-based permissions** are checked on the server for every protected action.
- **Private by design:** offers are visible only to the project owner; chat requires the other person to accept first.
- **Input is escaped** before it is shown on a page, so text typed by users cannot run as code.
- **Secrets stay on the server** (database credentials, signing keys, AI keys) and are not committed to this repository.
- **Human oversight:** the AI only suggests. Every label, brief field and question can be edited by the user, and nothing is sent to anyone automatically.
- **Honest output:** no assumption is presented as a fact. Unresolved fields say *To be confirmed*.
- **Data we collect:** only what the product needs (account details, posts, offers, messages). **[FILL IN: add your data retention approach if you have one.]**

## Testing and user feedback

**What we tested**

- Full deal flow end to end: sign up, post, review, offer, select, confirm, checkpoints, receipt, review, history
- Permission rules (for example a client cannot offer, and a freelancer cannot select an offer)
- Locked project: a second freelancer cannot offer after a selection
- Phone, tablet and desktop layouts
- **[FILL IN: add anything else you tested, such as bad input, long text or duplicate signups]**

**User feedback**

**[FILL IN: who you asked (roles only, no names), how many people, what they said, and what you changed because of it. Judges look for real evidence here. Do not invent any numbers or quotes.]**

## Run it locally

**[FILL IN: replace with your real commands. This is a template for a Node.js backend.]**

```bash
# 1. Clone
git clone <your-repo-url>
cd <your-repo-folder>

# 2. Backend
cd backend
npm install
cp .env.example .env      # then fill in the values
npm start                 # runs on http://localhost:3000

# 3. Frontend
# Open frontend/index.html in a browser, or serve the folder with any static server.
# Set the API address in the frontend config to http://localhost:3000
```

**Environment variables** (names only. Never commit real values.)

| Variable | What it is |
|---|---|
| `PORT` | Port the backend listens on |
| `DATABASE_URL` | Database connection string **[FILL IN: match your setup]** |
| `JWT_SECRET` | Long random secret used to sign login tokens **[FILL IN: match your setup]** |
| `CORS_ORIGIN` | Website address allowed to call the API (the Netlify URL) |

## Repository structure

**[FILL IN: replace with your real folders. Example:]**

```text
.
├── frontend/        # Static website deployed on Netlify
├── backend/         # API server deployed on Render
│   ├── src/
│   └── ...
├── docs/            # Round 1 plan, evidence, screenshots
└── README.md
```

## Team and contributions

Each member's role and contribution, as submitted in the form.

| Member | Role | What they built |
|---|---|---|
| **[FILL IN: name]** | Team Leader · Integration | **[FILL IN: e.g. repository, deployment, joining frontend and backend]** |
| **[FILL IN: name]** | Backend and Database | **[FILL IN]** |
| **[FILL IN: name]** | Frontend | **[FILL IN]** |
| **[FILL IN: name]** | AI and Verification | **[FILL IN]** |
| **[FILL IN: name]** | Research and Testing | **[FILL IN]** |
| **[FILL IN: name]** | Design and Documentation | **[FILL IN]** |

Commit history shows who contributed what. Any team member can explain or demonstrate their part.

## Known limitations and roadmap

**Known limitations (honest list)**

- **[FILL IN: AI requirement review, brief generator and quote verification: say whether they are included in this round or still to come.]**
- Chat updates when the page refreshes or polls, not instantly.
- Uploaded images and videos are limited to 4 files of 2 MB each.
- No email verification or password reset yet.
- **[FILL IN: add anything else that is not finished.]**

**Roadmap**

- Editable brief and checklist, and a prioritised question list for the client
- Shareable page where the client answers the questions
- Real-time chat
- AI suggestions of suitable freelancers by domain and budget (using real profiles only, never invented ones)
- Email verification and password reset
- Better media storage and search

## AI and tool disclosure

In line with the event rules, we disclose significant tools and AI assistance:

- **Claude (Anthropic)** was used as an AI assistant for planning, drafting documents, writing and reviewing code, and testing support. **[FILL IN: add any other AI, no-code or low-code tools used, and which parts they helped with.]**
- Existing libraries and frameworks are listed in the section above and are used under their licences.
- **[FILL IN: templates or boilerplate used, or "none".]**
- All work was reviewed, integrated and understood by the team, and each member can explain their own contribution.

---

*Built for CodeAstra / CodeCrafters India 2026
