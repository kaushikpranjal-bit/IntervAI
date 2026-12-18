/**
 * Safe development-only demo seed script.
 * Explicitly refuses to run in production or without ALLOW_DEV_SEED=true.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../modules/auth/auth.model');
const Question = require('../modules/questions/question.model');
const { sanitizeMongoUri } = require('../shared/utils/sanitize-uri.utils');

async function seedDevelopmentData() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run demo seed script in production environment.');
  }
  if (process.env.ALLOW_DEV_SEED !== 'true') {
    throw new Error('Set ALLOW_DEV_SEED=true explicitly to run development seeding.');
  }

  const uri = process.env.DEV_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai';
  if (!uri.includes('localhost') && !uri.includes('127.0.0.1') && !uri.includes('mongodb:')) {
    throw new Error('Development seed script only permits local/containerized development databases.');
  }

  console.log(`[Seed] Connecting to ${sanitizeMongoUri(uri)}`);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });

  try {
    const demoPassword = process.env.DEV_SEED_PASSWORD || 'DemoPass!2026';
    const accounts = [
      { fullName: 'Demo Admin', email: 'admin.demo@intervai.local', accountRole: 'ADMIN' },
      { fullName: 'Acme Tech Interviewer', email: 'company.demo@intervai.local', accountRole: 'COMPANY' },
      { fullName: 'Alex Candidate', email: 'student.demo@intervai.local', accountRole: 'STUDENT' }
    ];

    const createdUsers = {};
    for (const acc of accounts) {
      let user = await User.findOne({ email: acc.email });
      if (!user) {
        user = await User.create({
          ...acc,
          passwordHash: demoPassword,
          isActive: true,
          isEmailVerified: true
        });
      }
      createdUsers[acc.accountRole] = user;
    }

    const sampleQuestions = [
      {
        title: 'Two Sum',
        prompt: 'Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target.',
        type: 'CODING',
        topic: 'Arrays & Hashing',
        difficulty: 'EASY',
        isPublished: true,
        reviewStatus: 'PUBLISHED',
        isRepositoryQuestion: true,
        source: 'CURATED',
        constraints: ['2 <= nums.length <= 10^4', 'Exactly one solution exists'],
        examples: [{ input: '[2,7,11,15], 9', output: '[0,1]' }],
        testCases: [
          { input: '[2,7,11,15], 9', expectedOutput: '[0,1]', hidden: false },
          { input: '[3,2,4], 6', expectedOutput: '[1,2]', hidden: true }
        ],
        starterCode: 'function twoSum(nums, target) {\n  // Write your solution here\n}'
      },
      {
        title: 'URL Shortener Architecture',
        prompt: 'Design a scalable URL shortening service supporting 100M daily active links, custom aliases, and analytics.',
        type: 'SYSTEM_DESIGN',
        topic: 'Distributed Systems',
        difficulty: 'MEDIUM',
        isPublished: true,
        reviewStatus: 'PUBLISHED',
        isRepositoryQuestion: true,
        source: 'CURATED'
      }
    ];

    for (const q of sampleQuestions) {
      const normalizedPrompt = q.prompt.trim().toLowerCase().replace(/\s+/g, ' ');
      const exists = await Question.findOne({ normalizedPrompt, interview: null }).lean();
      if (!exists) {
        await Question.create({
          ...q,
          companyId: createdUsers.COMPANY._id,
          createdBy: createdUsers.COMPANY._id,
          normalizedPrompt
        });
      }
    }

    console.log('[Seed] Development demo accounts and curated sample questions verified.');
    require('../modules/assessments');
    await mongoose.model('AssessmentProblem').updateOne({_id:'practice-square'},{$setOnInsert:{
      title:'Square an integer',description:'Read one integer and print its square. For example, input 5 gives output 25.',
      constraints:'-1000 ≤ n ≤ 1000',inputFormat:'A single integer n',outputFormat:'Print n × n',difficulty:'EASY',
      cases:[0,-7,21,1000].map(n=>({input:String(n),expectedOutput:String(n*n)}))
    }},{upsert:true});
    await mongoose.model('Assessment').updateOne({_id:'practice-round'},{$setOnInsert:{
      title:'IntervAI practice round',description:'Try the coding workspace with a short warm-up problem.',
      startTime:new Date(Date.now()-60000),endTime:new Date(Date.now()+30*86400000),duration:30,status:'PUBLISHED',
      problems:[{problemId:'practice-square',displayOrder:1,points:100}]
    }},{upsert:true});
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  seedDevelopmentData()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed Error]:', err.message);
      process.exit(1);
    });
}

module.exports = { seedDevelopmentData };
