import { z } from "zod";

/**
 * Zod schema for master.json — the content source of truth.
 *
 * Validation runs whenever the master is loaded so a malformed edit fails
 * fast (before a tailor run) instead of producing a broken resume midway.
 */

const bulletSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  facts: z.array(z.string()).default([]),
  metrics: z.array(z.string()).default([]),
  keywords: z.array(z.string()).default([]),
  bold_keywords: z.array(z.string()).default([]),
  roles: z.array(z.string()).default([]),
  domain: z.string().default(""),
  /** false = omit from baseline render unless tailor explicitly includes. */
  default_include: z.boolean().default(true),
});

const educationSchema = z.object({
  credential: z.string().min(1),
  institution: z.string().nullable().optional(),
  date: z.string().optional(),
  start: z.string().optional(),
  end: z.string().optional(),
  type: z.enum(["degree", "certification"]),
  roles: z.array(z.string()).default([]),
});

const skillGroupSchema = z.object({
  label: z.string().min(1),
  items: z.array(z.string().min(1)).min(1),
  roles: z.array(z.string()).default([]),
});

const experienceSchema = z.object({
  company: z.string().min(1),
  location: z.string().default(""),
  title: z.string().min(1),
  title_variants: z.record(z.string()).default({}),
  start: z.string().min(1),
  end: z.string().min(1),
  bullets: z.array(bulletSchema).min(1),
});

const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  github_url: z.string().url().optional(),
  stack: z.array(z.string()).default([]),
  tech_display: z.string().optional(),
  summary: z.string().default(""),
  bullets: z.array(bulletSchema).min(1),
});

export const masterSchema = z.object({
  _meta: z.object({
    version: z.string(),
    last_updated: z.string(),
    source_resume: z.string().optional(),
    principle: z.string().optional(),
    target_roles: z.array(z.string()).default([]),
    tagging_legend: z.record(z.string()).optional(),
  }),
  personal: z.object({
    name: z.string().min(1),
    phone: z.string().min(1),
    email: z.string().email(),
    location_note: z.string().default(""),
    links: z.object({
      linkedin: z.string().url().optional(),
      github: z.string().url().optional(),
      portfolio: z.string().url().optional(),
    }),
  }),
  education: z.array(educationSchema).min(1),
  skills: z.record(skillGroupSchema),
  experience: z.array(experienceSchema).min(1),
  projects: z.array(projectSchema).default([]),
  tailor_fields: z
    .object({
      role_priority_defaults: z.record(z.array(z.string())).default({}),
      /** IDs sourced from non-baseline resume variants; default_include is false. */
      extended_bullet_ids: z.array(z.string()).default([]),
      notes: z.string().optional(),
    })
    .optional(),
});

export type Master = z.infer<typeof masterSchema>;
export type MasterBullet = z.infer<typeof bulletSchema>;
export type MasterExperience = z.infer<typeof experienceSchema>;
export type MasterProject = z.infer<typeof projectSchema>;
export type MasterEducation = z.infer<typeof educationSchema>;
export type MasterSkillGroup = z.infer<typeof skillGroupSchema>;
