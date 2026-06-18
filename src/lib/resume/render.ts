import type {
  ResolvedResume,
  ResolvedBulletDecision,
} from "./resolve";
import type { MasterEducation } from "../master/schema";
import { loadStyleCss, wrapDocument } from "./template";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

interface Seg {
  text: string;
  bold: boolean;
}

/**
 * Wrap each bold term in <b> without nesting. Works on segment list so a
 * shorter term never matches inside an already-bolded span.
 */
function boldify(text: string, terms: string[]): string {
  const cleaned = [...new Set(terms)]
    .map((t) => t.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  let segs: Seg[] = [{ text, bold: false }];

  for (const term of cleaned) {
    const next: Seg[] = [];
    for (const seg of segs) {
      if (seg.bold) {
        next.push(seg);
        continue;
      }
      let rest = seg.text;
      let i = rest.indexOf(term);
      if (i === -1) {
        next.push(seg);
        continue;
      }
      while (i !== -1) {
        if (i > 0) next.push({ text: rest.slice(0, i), bold: false });
        next.push({ text: term, bold: true });
        rest = rest.slice(i + term.length);
        i = rest.indexOf(term);
      }
      if (rest) next.push({ text: rest, bold: false });
    }
    segs = next;
  }

  return segs
    .map((s) => (s.bold ? `<b>${escapeHtml(s.text)}</b>` : escapeHtml(s.text)))
    .join("");
}

function renderBullets(bullets: ResolvedBulletDecision[]): string {
  return bullets
    .map((b) => `          <li>${boldify(b.text, b.boldTerms)}</li>`)
    .join("\n");
}

function renderHeader(p: ResolvedResume["personal"]): string {
  const links: string[] = [];
  if (p.links.linkedin)
    links.push(
      `<a href="${p.links.linkedin}" target="_blank" style="text-decoration: underline;">LinkedIn</a>`,
    );
  if (p.links.github)
    links.push(
      `<a href="${p.links.github}" target="_blank" style="text-decoration: underline;">Github</a>`,
    );
  if (p.links.portfolio)
    links.push(
      `<a href="${p.links.portfolio}" target="_blank" style="text-decoration: underline;">Portfolio</a>`,
    );

  return `    <header>
      <h1>${escapeHtml(p.name.toUpperCase())}</h1>
      <h2>
        ${escapeHtml(p.phone)} | ${escapeHtml(p.location_note)} |
        <a href="mailto:${p.email}">${escapeHtml(p.email)}</a> |
        ${links.join(" | ")}
      </h2>
    </header>`;
}

function renderEducation(items: MasterEducation[]): string {
  const rows = items
    .map((e) => {
      const time = e.type === "certification" ? e.date : `${e.start} - ${e.end}`;
      let head: string;
      if (e.type === "degree" && e.institution) {
        // master credential like "MS, Computer Science" -> abbr + field
        const [abbrRaw, ...fieldParts] = e.credential.split(",");
        const abbr = abbrRaw.trim();
        const field = fieldParts.join(",").trim();
        head = `<h4>${escapeHtml(e.institution)} <span>- <b>${escapeHtml(
          abbr,
        )}</b> - ${escapeHtml(field)}</span></h4>`;
      } else {
        head = `<h4>${escapeHtml(e.credential)}</h4>`;
      }
      return `      <div class="title1">
        ${head}
        <h4 class="time">${escapeHtml(time ?? "")}</h4>
      </div>`;
    })
    .join("\n");

  return `    <section class="edu">
      <div class="title">
        <h3>EDUCATION</h3>
        <hr />
      </div>
${rows}
    </section>`;
}

function renderSkills(groups: ResolvedResume["skills"]): string {
  const rows = groups
    .map(
      (g) =>
        `      <p><span>${escapeHtml(g.label)}:</span> ${escapeHtml(
          g.items.join(", "),
        )}</p>`,
    )
    .join("\n");

  return `    <section class="skills">
      <div class="title">
        <h3>SKILLS</h3>
        <hr />
      </div>
${rows}
    </section>`;
}

function renderWork(items: ResolvedResume["experience"]): string {
  const blocks = items
    .map(
      (exp) => `      <div class="item">
        <div class="title1">
          <h4>${escapeHtml(`${exp.company}, ${exp.location}`)}</h4>
          <h4 class="time">${escapeHtml(exp.dates)}</h4>
        </div>
        <div class="title2">
          <h4>${escapeHtml(exp.title)}</h4>
        </div>
        <ul>
${renderBullets(exp.bullets)}
        </ul>
      </div>`,
    )
    .join("\n");

  return `    <section class="work">
      <div class="title">
        <h3>WORK EXPERIENCE</h3>
        <hr />
      </div>
${blocks}
    </section>`;
}

function renderProjects(items: ResolvedResume["projects"]): string {
  const blocks = items
    .map((proj) => {
      const gh = proj.githubUrl
        ? ` <a href="${proj.githubUrl}" target="_blank" class="github-link"><i class="fab fa-github"></i></a>`
        : "";
      return `      <div class="item">
        <div class="title1">
          <h4><b>${escapeHtml(proj.name)}</b>${gh}</h4>
          <span class="time">${escapeHtml(proj.techDisplay)}</span>
        </div>
        <div class="title2">
          <h4><i>${escapeHtml(proj.summary)}</i></h4>
        </div>
        <ul>
${renderBullets(proj.bullets)}
        </ul>
      </div>`;
    })
    .join("\n");

  return `    <section class="project">
      <div class="title">
        <h3>PROJECTS</h3>
        <hr />
      </div>
${blocks}
    </section>`;
}

/** Render the inner body HTML (sections only) following the SSOT contract. */
export function renderResumeBody(resume: ResolvedResume): string {
  return [
    renderHeader(resume.personal),
    renderEducation(resume.education),
    renderSkills(resume.skills),
    renderWork(resume.experience),
    renderProjects(resume.projects),
  ].join("\n");
}

/** Render a full, self-contained HTML document with inlined SSOT CSS. */
export async function renderResumeHtml(
  resume: ResolvedResume,
): Promise<string> {
  const css = await loadStyleCss();
  const body = renderResumeBody(resume);
  const title = `Resume_${resume.personal.name.replace(/\s+/g, "_")}`;
  return wrapDocument({ title, bodyInner: body, css });
}

/** Strip tags to produce the ATS-debug plain-text version. */
export function renderResumeText(resume: ResolvedResume): string {
  const lines: string[] = [];
  const p = resume.personal;
  lines.push(p.name.toUpperCase());
  lines.push(`${p.phone} | ${p.location_note} | ${p.email}`);
  const links = [p.links.linkedin, p.links.github, p.links.portfolio].filter(
    Boolean,
  );
  if (links.length) lines.push(links.join(" | "));
  lines.push("");

  lines.push("EDUCATION");
  for (const e of resume.education) {
    const time = e.type === "certification" ? e.date : `${e.start} - ${e.end}`;
    const head =
      e.type === "degree" && e.institution
        ? `${e.institution} - ${e.credential}`
        : e.credential;
    lines.push(`${head}  (${time ?? ""})`);
  }
  lines.push("");

  lines.push("SKILLS");
  for (const g of resume.skills) lines.push(`${g.label}: ${g.items.join(", ")}`);
  lines.push("");

  lines.push("WORK EXPERIENCE");
  for (const exp of resume.experience) {
    lines.push(`${exp.company}, ${exp.location}  (${exp.dates})`);
    lines.push(exp.title);
    for (const b of exp.bullets) lines.push(`- ${b.text}`);
    lines.push("");
  }

  lines.push("PROJECTS");
  for (const proj of resume.projects) {
    lines.push(`${proj.name}  [${proj.techDisplay}]`);
    if (proj.summary) lines.push(proj.summary);
    for (const b of proj.bullets) lines.push(`- ${b.text}`);
    lines.push("");
  }

  return lines.join("\n").trim() + "\n";
}
