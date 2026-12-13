// Small helpers that turn untrusted AI output into a predictable shape.
const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = (v, max = 10, f = (x) => str(x, 300)) =>
  (Array.isArray(v) ? v : []).map(f).filter((x) => (typeof x === 'object' ? Object.values(x).some((y) => (Array.isArray(y) ? y.length : y)) : x)).slice(0, max);
const strs = (v, max = 10, len = 300) => arr(v, max, (x) => str(x, len));

function stage(s) {
  s = obj(s);
  return { skills: strs(s.skills, 8, 100), topics: strs(s.topics, 10), projects: strs(s.projects, 5), objectives: strs(s.objectives, 6), outcomes: strs(s.outcomes, 6) };
}

function normalizeCareer(d) {
  d = obj(d);
  const careers = arr(d.careers, 3, (c) => {
    c = obj(c);
    return { title: str(c.title, 100), whyItMatches: str(c.whyItMatches, 900), jobRoles: strs(c.jobRoles, 6, 100), skillsNeeded: strs(c.skillsNeeded, 10, 100) };
  }).filter((c) => c.title);
  if (!careers.length) return null;
  const g = obj(d.skillGap), r = obj(d.roadmap), a = obj(d.actionPlan);
  return {
    careers,
    skillGap: {
      skillsYouHave: strs(g.skillsYouHave, 15, 100),
      missingSkills: arr(g.missingSkills, 10, (m) => ({ skill: str(obj(m).skill, 100), whyItMatters: str(obj(m).whyItMatters, 400), priority: str(obj(m).priority, 20) })).filter((m) => m.skill)
    },
    roadmap: { beginner: stage(r.beginner), intermediate: stage(r.intermediate), advanced: stage(r.advanced) },
    actionPlan: { immediateSteps: strs(a.immediateSteps, 6), weeklyGoals: strs(a.weeklyGoals, 8), portfolioProjects: strs(a.portfolioProjects, 5), internshipPrep: strs(a.internshipPrep, 6) }
  };
}

function normalizeResume(d) {
  d = obj(d);
  const overallFeedback = str(d.overallFeedback, 1500);
  if (!overallFeedback) return null;
  const sk = obj(d.skills);
  return {
    overallFeedback,
    strengths: strs(d.strengths, 8),
    skills: { technical: strs(sk.technical, 25, 80), soft: strs(sk.soft, 15, 80) },
    weakSections: arr(d.weakSections, 8, (w) => ({ section: str(obj(w).section, 80), issue: str(obj(w).issue, 400) })).filter((w) => w.section),
    improvements: arr(d.improvements, 10, (w) => ({ section: str(obj(w).section, 80), suggestion: str(obj(w).suggestion, 500) })).filter((w) => w.suggestion),
    relevantRoles: strs(d.relevantRoles, 8, 100),
    skillsToDevelop: strs(d.skillsToDevelop, 10, 100),
    actionItems: strs(d.actionItems, 8)
  };
}

function normalizeRoadmap(d) {
  d = obj(d);
  const stages = arr(d.stages, 5, (s) => {
    s = obj(s);
    return { name: str(s.name, 80), duration: str(s.duration, 60), skills: strs(s.skills, 8, 100), topics: strs(s.topics, 10), projects: strs(s.projects, 5), milestones: strs(s.milestones, 8), outcomes: strs(s.outcomes, 6) };
  }).filter((s) => s.name);
  if (!stages.length) return null;
  return { summary: str(d.summary, 800), stages };
}

module.exports = { str, obj, arr, strs, normalizeCareer, normalizeResume, normalizeRoadmap };
