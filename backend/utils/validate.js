// Input validation for the three endpoints. Returns { value } or { error }.
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : '');
const list = (v, maxItems, maxLen) => {
  const a = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  return a.map((x) => clean(String(x), maxLen)).filter(Boolean).slice(0, maxItems);
};

function career(b) {
  b = b && typeof b === 'object' ? b : {};
  const v = {
    educationLevel: clean(b.educationLevel, 80), degree: clean(b.degree, 120), year: clean(b.year, 40),
    interests: list(b.interests, 12, 60), otherInterests: clean(b.otherInterests, 200),
    technicalSkills: list(b.technicalSkills, 30, 60), softSkills: list(b.softSkills, 12, 60), otherSkills: clean(b.otherSkills, 300),
    careerField: clean(b.careerField, 120), preferredRoles: clean(b.preferredRoles, 200),
    shortTermGoals: clean(b.shortTermGoals, 400), longTermGoals: clean(b.longTermGoals, 400)
  };
  if (!v.educationLevel || !v.degree) return { error: 'Please enter your education level and degree or stream.' };
  if (!v.interests.length && !v.otherInterests && !v.technicalSkills.length && !v.softSkills.length && !v.otherSkills) return { error: 'Please add at least one interest or skill.' };
  return { value: v };
}

function resume(b) {
  b = b && typeof b === 'object' ? b : {};
  const text = clean(b.resumeText, 60000).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  if (text.length < 80) return { error: 'The resume text is too short to analyze. Upload a text-based PDF/DOCX or paste more text.' };
  return { value: { resumeText: text.slice(0, 20000), truncated: text.length > 20000, targetRole: clean(b.targetRole, 120) } };
}

function roadmap(b) {
  b = b && typeof b === 'object' ? b : {};
  const level = clean(b.level, 20).toLowerCase();
  const hours = Number(b.hoursPerWeek);
  const v = { targetCareer: clean(b.targetCareer, 120), currentSkills: list(b.currentSkills, 30, 60), level, hoursPerWeek: hours };
  if (!v.targetCareer) return { error: 'Please enter a target career.' };
  if (!['beginner', 'intermediate', 'advanced'].includes(level)) return { error: 'Level must be beginner, intermediate or advanced.' };
  if (!Number.isFinite(hours) || hours < 1 || hours > 60) return { error: 'Weekly learning time must be between 1 and 60 hours.' };
  return { value: v };
}
module.exports = { career, resume, roadmap };
