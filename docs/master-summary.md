# Master Resume — Summary

> Snapshot of `master.json` (v2.1, updated 2026-06-20). This is the **content source of truth** that every tailored resume is generated from.
> **Legend:** ★ = **baseline** bullet (on the verified one-page resume by default) · ○ = **extended** bullet (in the pool; pulled in only when a JD clearly warrants it).

## Profile

- **Name:** AJ Liu
- **Phone:** 215-281-6977 · **Email:** yujunliu150@gmail.com · *Willing to relocate*
- **LinkedIn:** linkedin.com/in/yujun-liu-challenger · **GitHub:** github.com/AJun01

## Education

- **MS, Computer Science** — Boston University (Sep 2023 – May 2025)
- **BS, Information Sciences & Technology** — Pennsylvania State University (Aug 2018 – May 2022)
- **AWS Certified Solutions Architect – Associate** (Jan 2026)

## Skills (3 groups)

- **Languages & Frameworks (19):** Java (Spring Boot), Python (FastAPI), Go, C++, SQL, TypeScript, JavaScript, Node.js (Express), React (Next.js), JUnit/Mockito, Jest/Pytest, PyTorch, PHP, Android SDK, **C#, Redux, Unity, ROS, Material-UI**
- **AI & Data Infrastructure (26):** RAG, Agentic Workflows, LangChain, LangGraph, Vector Databases, ChromaDB, Pinecone, Redis, Kafka, Spark, Airflow, BigQuery, ACID Transactions, RBAC, Multi-tenancy, BERT/NLP, RAGAS, OpenAI API, PostgreSQL, MongoDB, Supabase, Firebase, TensorFlow, **RabbitMQ, Pulsar, Connection Pooling**
- **Cloud & DevOps (14):** AWS, Azure, Docker, Kubernetes, Terraform, GitHub Actions (CI/CD), Prometheus, ELK, Distributed Tracing, Lambda, API Gateway, ECS Fargate, pgAudit, **OAuth/JWT**
- *Design tools (Figma, Illustrator, InDesign) kept in the Teamwave bullet keywords — surfaced for design-relevant JDs, not on the lean baseline skills line.*

## Experience (6)

### iOffer.AI — Forward Deployment & AI Developer · Cambridge, MA · Sep 2024 – Present
*5 baseline + 13 extended bullets. Title varies by role (SWE→Software Engineer, AI Engineer, FDE→Forward Deployment Engineer, FSE→Full Stack Engineer & AI Developer).*

- ★ Led pre-sales technical discovery for an AI-native B2B platform, designing migration workflows to onboard enterprise customers
- ★ Architected a multi-tenant **RBAC** permission matrix securing enterprise onboarding with zero privilege escalation
- ★ Built a multi-agent orchestration service (ReAct + semantic routing, unified function-calling) achieving **96%** reusable counseling-report content
- ★ Reengineered agentic-pipeline data ingestion with a fine-tuned knowledge base, elevating data quality by **400%**
- ★ Decoupled request handling from heavy multi-agent execution with a **Procrastinate (Postgres-backed) job queue**, smoothing bursty load into async workers (Render + Supabase, 40+ users)
- ○ *Extended pool (17):* FastAPI/Alembic core logic · LangChain RAG (ChromaDB/RAGAS, +25% acc / −30% latency) · Jest+Pytest 96% coverage · LangGraph multi-agent engine (−35% review) · concurrent RBAC messaging · pgAudit audit infra · Spark/Airflow/**Kafka**→BigQuery ETL · BERT entity resolution (98.5%) · Pinecone vector DB (−40% latency) · −40% LLM token cost (Redis cache) · AI DevOps agent (Gemini 2.0) · RBAC framework (sub-10ms) · LLM B2B college-app platform · **4-stage intake agent pipeline + deadline crawler** · **300s timeout + circuit breaker** · **stateless workers (state externalized to Postgres queue table)** · **diagnosed connection saturation → capped workers/instances to the connection ceiling**

### CENYA — Full-Stack Software Engineer · Remote · Sep 2024 – Present
*0 baseline + 4 extended (e-commerce / full-stack; surfaced for full-stack & e-commerce JDs). Newly split out from iOffer.*

- ○ Built a full-stack platform automating online-order processing during **TikTok Live** streams (Next.js, Supabase, Firebase), +**60%** efficiency
- ○ Deployed scalable microservices with async task queues (**Bull, Redis**) for live-stream surges; Supabase real-time sync + Firebase auth
- ○ Engineered an **EZ-Print** module for auto batch shipping labels, cutting manual fulfillment time **80%**
- ○ Refactored GPT-generated code into a maintainable codebase with coding standards + an automated test suite in **CI**
- ○ Integrated multi-platform APIs into a unified dashboard for centralized order/product/analytics management

### Google Summer of Code 2024 @ GFOSS — Open-Source Module Developer · Remote · May–Aug 2024
*5 baseline (all on the one-pager).*

- ★ Selected from **40,000+** applicants to an open-source HTTPS traffic-simulation tool for large-scale load injection
- ★ Published an npm module automating **OpenAPI** parsing — config time to seconds, **100%** endpoint coverage
- ★ Built a config-driven anonymization middleware for real-time PII sanitization (**100%** coverage)
- ★ Integrated GPT-4o to orchestrate agentic workflows for dynamic scenario generation + PII masking
- ★ Ran CI/CD practices (PRs, automated workflows) across Agile cycles

### LeadershipEdge — Web Developer · Newark, DE · Sep 2022 – Jul 2023
*4 baseline.*

- ★ Built a WordPress + HTML/CSS survey site with interactive UI
- ★ Engineered custom **PHP** API hooks parsing submissions into a **MySQL** database (phpMyAdmin)
- ★ SQL-driven visualization of MBTI-style results / personalized feedback
- ★ Yoast SEO optimization → **40%** weekly user increase; Jetpack security

### Teamwave PC — Technical Trainee · DE · Jan–Jul 2023
*0 baseline + 2 extended (deep pool — not on any recent resume; kept as a fallback).*

- ○ Commercial-grade brand marketing site on Wix
- ○ Lead-engineered AWS migration of the enterprise system (serverless: S3 + CloudFront + Lambda + API Gateway)
- ○ Brand UI/UX mockups — wireframing/prototyping (Figma) + visual design (Illustrator, InDesign)

### Pennsylvania State University — Teaching Assistant · University Park, PA · Jan – May 2022
*0 baseline + 2 extended (robotics TA; surfaced for robotics/teaching-relevant JDs).*

- ○ Prepared a Linux/**ROS** robotics dev-environment image + Gazebo TurtleBot simulation docs for student projects
- ○ Co-taught hands-on robotics sessions bilingually with an international teaching team

## Projects (8)

### Agentic Film Production Workflow: Backlot Alpha — *React, FastAPI, Redis, MinIO, Anthropic Claude, Google GenAI, LlamaIndex*
*6 baseline.* [github.com/AJun01/Backlot-Film-Maker](https://github.com/AJun01/Backlot-Film-Maker)
Agent-driven film pipeline · React-Flow Chat-to-DAG (SSE) · Redis roundtable (Coordinator/Moderator) · Claude Extended-Thinking streaming · LlamaIndex + Pydantic asset consistency · MinIO pre-signed I/O + ToolGate.

### AI Chatbot: BU Virtual Assistant (Capstone) — *Java, Spring Boot, React, AWS*
*3 baseline + 2 extended.* [github](https://github.com/BUMETCS673/seprojects-cs673olf24team1)
React + Spring Boot advisor on AWS (**150+** students week 1) · Jira lifecycle · JUnit + RTL **95%** coverage · (ext) GitHub Actions CI/CD · black-box testing.

### Layer5 Meshery: Infrastructure Management (Open-Source) — *Golang, React, Cloud-Native*
*3 extended.* ⚠️ no `github_url` set.
Mesheryctl CLI extension · React/Material-UI dashboard fixes · Golang core unit tests.

### Autonomous Robotics Rescue Mission (Lockheed Martin) — *Java, Android SDK*
*3 extended.*
Reverse-engineered Unitree quadruped · Android app (TensorFlow Lite vision, iBeacon) · async mission-logging pipelines (REST + SQLite).

### Microservices Full-Stack App (Bootcamp) — *Node.js, Express, React, Docker, Kubernetes, MongoDB*
*3 extended.*
Extensible Express microservices + event bus · JWT/OAuth auth + MongoDB persistence · CI/CD via GitHub Actions + Kubernetes.

### SmartSort: AI File Sorter — *Java, Spring Boot, OpenAI API*
*2 extended.*
AI-driven file auto-categorization with OpenAI · RESTful Java/Spring Boot APIs for processing + feedback.

### AI-NPC TalkBot — *Unity, Java, OpenAI API*
*2 extended.*
Unity mini-game with OpenAI ChatGPT-driven NPC dialogue · Java APIs bridging Unity ↔ OpenAI.

### Ephemera: Serverless On-Demand Compute Orchestration — *AWS CDK, Lambda, EC2, S3, DynamoDB Streams, API Gateway, IAM*
*5 extended. High-signal cloud/infra project; pairs with the AWS Solutions Architect cert.*
Event-driven pipeline (API Gateway → Lambda → S3 → DynamoDB Streams → Lambda) with pre-signed direct-to-S3 uploads · Lambda control plane provisioning **ephemeral EC2 workers** via base64 user-data, self-terminating via IMDSv2 (pay-per-job, zero idle) · least-privilege IAM with **PassRole**-guarded orchestration · entire stack as **AWS CDK** IaC · React/TS upload client.

## How tailoring uses this

- **One-page baseline = the ★ bullets** (23 total: iOffer 5 · GSoC 5 · LeadershipEdge 4 · Backlot 6 · BU 3). These mirror `resume.html` and earn interviews un-tailored.
- **Extended pool = the ○ bullets** (38 total). The tailor pulls them in *only* when a JD warrants — e.g. data-eng JD → iOffer ETL/vector bullets; full-stack/e-commerce JD → CENYA + bootcamp microservices; OSS → Meshery; mobile/robotics → Lockheed + Penn State TA; AI side-projects → SmartSort/TalkBot.
- **Per-role title variants** and **role tags** (SDE/SWE/AI Engineer/FDE/FSE) steer selection; default priorities live in `tailor_fields.role_priority_defaults`.
- **Guardrails:** ≤~30% change budget, metrics preserved verbatim, no fabricated numbers.

## Open items to confirm

1. **CENYA & iOffer dates overlap** — both read *Sep 2024 – Present*. Set CENYA's real (non-overlapping) range so a resume that surfaces both doesn't look like two concurrent full-time jobs.
2. **Teamwave PC** — appears on none of your recent resumes; currently kept as deep pool. Keep or drop?
3. **Meshery** has no `github_url` while labeled open-source — add the repo link (the GitHub-verify gate, when built, will flag this).
4. **Email/name:** master uses `yujunliu150@gmail.com` + "AJ Liu". Confirm that's the address you want on outgoing resumes.
