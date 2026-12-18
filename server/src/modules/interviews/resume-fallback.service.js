/**
 * Reads skills and projects from resume text and writes interview questions from them
 * without an AI service, so the feature also works when no AI key is configured.
 */
const SKILL_QUESTIONS = {
  Java: 'What is the difference between == and .equals() in Java, and when does each give a surprising result?',
  JavaScript: 'Explain closures in JavaScript with a small example. Where have you used one?',
  TypeScript: 'What problems does TypeScript catch that plain JavaScript does not? Give an example from your own code.',
  Python: 'What is the difference between a list, a tuple and a set in Python, and when would you pick each one?',
  'C++': 'What is the difference between passing by value, by reference and by pointer in C++?',
  C: 'How does memory allocation with malloc work in C, and what happens if you forget to free it?',
  'C#': 'What is the difference between a class and a struct in C#?',
  Go: 'How do goroutines and channels work together in Go?',
  Kotlin: 'How does Kotlin protect you from null pointer errors?',
  PHP: 'How do you protect a PHP application from SQL injection?',
  React: 'What makes a React component re-render, and how do you avoid re-renders that are not needed?',
  Angular: 'What is dependency injection in Angular, and why is it useful?',
  Vue: 'How does Vue know which parts of the page to update when data changes?',
  'Next.js': 'What is the difference between server-side rendering and static generation in Next.js?',
  HTML: 'What is semantic HTML, and why does it matter?',
  CSS: 'When would you use Flexbox and when would you use Grid?',
  Tailwind: 'What are the advantages and disadvantages of Tailwind compared with normal CSS files?',
  'Node.js': 'Node.js runs JavaScript on a single thread. How does it still handle many requests at the same time?',
  'Express.js': 'What is middleware in Express.js? Describe one you have written or used.',
  Django: 'What happens between a request reaching Django and the response being sent?',
  Flask: 'How would you structure a Flask application once it grows beyond one file?',
  'Spring Boot': 'What is dependency injection in Spring Boot, and how does it make testing easier?',
  MongoDB: 'When would you store data inside one MongoDB document, and when would you use a reference to another collection?',
  SQL: 'What is a database index? When can adding one make things slower?',
  MySQL: 'Explain the difference between INNER JOIN and LEFT JOIN with an example.',
  PostgreSQL: 'What does a transaction guarantee in PostgreSQL, and when have you needed one?',
  Redis: 'What would you use Redis for, and what happens to the data if it restarts?',
  Firebase: 'How do you stop one user from reading another user’s data in Firebase?',
  'Socket.IO': 'How is a Socket.IO connection different from normal HTTP requests? What happens when the user’s network drops?',
  WebRTC: 'In WebRTC, what is signalling needed for if the video goes directly between the two browsers?',
  'REST APIs': 'How do you choose between GET, POST, PUT and DELETE, and which status codes would you return for errors?',
  GraphQL: 'What problem does GraphQL solve compared with REST?',
  Docker: 'What is the difference between a Docker image and a container?',
  Kubernetes: 'What does Kubernetes do when a container crashes?',
  AWS: 'Which AWS services have you used, and what did each one do in your project?',
  Azure: 'Which Azure services have you used, and what did each one do in your project?',
  Git: 'Two people changed the same lines and Git shows a merge conflict. How do you solve it step by step?',
  Jest: 'What do you test first when you add Jest to a project, and what do you choose not to test?',
  'Machine Learning': 'What is overfitting, how do you notice it, and how do you reduce it?',
  TensorFlow: 'Describe a model you built with TensorFlow and how you measured whether it was good.',
  PyTorch: 'Describe the training loop of a model you built with PyTorch.',
  Pandas: 'How do you handle missing values in Pandas, and how do you decide what to do with them?',
  'Data Structures & Algorithms': 'Pick a data structure you used in a real project. Why was it the right choice, and what is its time complexity?',
  'Object-Oriented Programming': 'Explain inheritance and composition. When would you choose composition?',
  'Operating Systems': 'What is a deadlock, and how can a program avoid it?',
  'Computer Networks': 'What happens from the moment you type a web address until the page appears?',
  DBMS: 'What is normalization, and when would you choose not to normalize a table?'
};

const ALIASES = {
  React: ['react', 'react.js', 'reactjs'],
  Vue: ['vue', 'vue.js', 'vuejs'],
  'Next.js': ['next.js', 'nextjs'],
  'Node.js': ['node.js', 'nodejs', 'node js'],
  'Express.js': ['express.js', 'expressjs', 'express'],
  'Socket.IO': ['socket.io', 'socketio', 'websocket', 'websockets'],
  'REST APIs': ['rest api', 'rest apis', 'restful', 'restful api', 'restful apis', 'restful backend apis'],
  PostgreSQL: ['postgresql', 'postgres'],
  'Spring Boot': ['spring boot', 'springboot'],
  Tailwind: ['tailwind', 'tailwind css', 'tailwindcss'],
  Go: ['golang'],
  'Data Structures & Algorithms': ['data structures', 'data structures and algorithms', 'dsa'],
  'Object-Oriented Programming': ['object-oriented programming', 'object oriented programming', 'oop', 'oops'],
  DBMS: ['dbms', 'database management systems', 'database management'],
  'Machine Learning': ['machine learning', 'deep learning']
};

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const mentions = (text, skill) =>
  (ALIASES[skill] || [skill.toLowerCase()]).some((word) =>
    // C must be a listed item ("C, Java"), otherwise any single letter would match
    skill === 'C'
      ? /(?:^|[,:|/]\s*)C\s*(?:[,|/]|$)/m.test(text)
      : new RegExp(`(?<![\\w+#.])${escapeRegex(word).replace(/ /g, '\\s+')}(?![\\w+#])`, 'i').test(text)
  );

const findSkills = (text) => Object.keys(SKILL_QUESTIONS).filter((skill) => mentions(text, skill));

const HEADING_WORD = /\b(projects?|skills|education|experiences?|internships?|certifications?|certificates|achievements?|summary|objective|profiles?|publications|activities|interests|languages|responsibilit(?:y|ies)|awards|extracurriculars?)\b/i;
const isHeading = (line) =>
  line.length <= 45 &&
  !/[|.,]/.test(line) &&
  HEADING_WORD.test(line) &&
  (line === line.toUpperCase() || line.replace(/[:&]/g, ' ').trim().split(/\s+/).length <= 3);
const BULLET = /^[•●▪◦‣∙*–-]\s*/;

const getSection = (text, pattern) => {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const start = lines.findIndex((line) => isHeading(line) && pattern.test(line));
  if (start < 0) return [];
  const length = lines.slice(start + 1).findIndex(isHeading);
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length);
};

const bulletLevel = (line) => {
  if (/^[•●▪∙]/.test(line)) return 1;
  return BULLET.test(line) ? 2 : 0;
};

/** A project title names technologies after "|", or is followed by more deeply indented points. */
const findProjects = (text) => {
  const lines = getSection(text, /project/i);
  const isTitle = (raw, i) => {
    const line = raw.replace(BULLET, '');
    if (!/^[A-Z0-9]/.test(line) || /\.$/.test(line) || line.length > 200) return false;
    const level = bulletLevel(raw);
    if (level === 0 && line.includes('|')) return true;
    return i + 1 < lines.length && bulletLevel(lines[i + 1]) > level;
  };
  const starts = lines.map((line, i) => (isTitle(line, i) ? i : -1)).filter((i) => i >= 0);
  const projects = [];
  starts.forEach((start, n) => {
    const name = lines[start]
      .replace(BULLET, '')
      .split(/\||\s—\s/)[0]
      .replace(/\s*\(?\b(?:19|20)\d{2}\b.*$/, '')
      .replace(/[\s:–-]+$/, '')
      .trim()
      .slice(0, 120);
    if (name.length < 3 || projects.some((p) => p.name === name)) return;
    projects.push({ name, skills: findSkills(lines.slice(start, starts[n + 1]).join('\n')) });
  });
  return projects.slice(0, 6);
};

const extractResumeDetails = (text) => ({
  skills: findSkills(String(text || '')),
  projects: findProjects(text).map((p) => p.name),
  education: getSection(text, /education/i).filter((line) => !BULLET.test(line)).slice(0, 4),
  experience: getSection(text, /experience|internship/i).filter((line) => !BULLET.test(line)).slice(0, 5)
});

const PROJECT_QUESTIONS = [
  (p) => ({
    prompt: `Your resume lists the project "${p.name}". What problem does it solve, and which parts did you build yourself?`,
    expectedKeywords: ['problem', 'role', 'features', ...p.skills.slice(0, 3)]
  }),
  (p) => p.skills.length && ({
    prompt: `In "${p.name}" you used ${p.skills.slice(0, 2).join(' and ')}. Why did you choose ${p.skills.length > 1 ? 'them' : 'it'}, and what else could you have used?`,
    expectedKeywords: ['reason', 'alternative', 'trade-off', ...p.skills.slice(0, 2)]
  }),
  (p) => ({
    prompt: `What was the hardest bug or technical problem you faced in "${p.name}"? How did you find the cause and fix it?`,
    expectedKeywords: ['cause', 'debugging', 'fix', 'result']
  }),
  (p) => ({
    prompt: `If 10,000 people started using "${p.name}" tomorrow, what would break first, and what would you change?`,
    expectedKeywords: ['bottleneck', 'database', 'caching', 'scaling']
  })
];

/** Returns up to `count` questions that are not already in `existingPrompts`. */
const buildResumeQuestions = ({ resume = {}, existingPrompts = [], count = 3 }) => {
  const text = String(resume.text || '');
  const fromText = findProjects(text);
  const projects = fromText.length
    ? fromText
    : (resume.projects || []).map((p) => ({ name: String(p).split(/[|:]/)[0].trim().slice(0, 120), skills: findSkills(String(p)) })).filter((p) => p.name);
  const listed = [...(resume.skills || []), ...(resume.technologies || [])].join(', ');
  const skills = findSkills(`${listed}\n${text}`);

  const projectQuestions = PROJECT_QUESTIONS.flatMap((make) =>
    projects.map((p) => make(p)).filter(Boolean).map((q) => ({ ...q, topic: 'Resume Project' }))
  );
  const skillQuestions = skills.map((skill) => ({ prompt: SKILL_QUESTIONS[skill], topic: skill, expectedKeywords: [skill] }));

  const used = new Set(existingPrompts.map((p) => String(p || '').trim().toLowerCase()));
  const fresh = (list) => list.filter((q) => !used.has(q.prompt.trim().toLowerCase()));
  const a = fresh(projectQuestions);
  const b = fresh(skillQuestions);
  const picked = [];
  while (picked.length < count && (a.length || b.length)) {
    // Two project questions for every skill question
    const next = picked.length % 3 === 2 ? b.shift() || a.shift() : a.shift() || b.shift();
    picked.push({ ...next, type: 'TEXT', difficulty: 'MEDIUM' });
  }
  return picked;
};

module.exports = { extractResumeDetails, buildResumeQuestions };
