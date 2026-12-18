import type {
  Difficulty,
  GeneratedQuestion,
  InterviewType,
  QuestionGenerationRequest,
  QuestionGenerationResponse,
} from "./types.js";

interface CuratedQuestionDef {
  prompt: string;
  topic: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  type: "CODING" | "MCQ" | "TEXT" | "SYSTEM_DESIGN";
  expectedKeywords: string[];
  options?: string[];
  correctOptionIndex?: number;
  starterCode?: string;
  driverCode?: string;
  referenceSolution?: string;
  constraints?: string[];
  examples?: Array<{ input: string; output: string; explanation?: string }>;
  testCases?: Array<{ input: string; expectedOutput: string }>;
  modes: Array<"DSA" | "CORE_CS" | "PROJECT" | "MIXED">;
  tags: string[];
}

const CURATED_QUESTIONS: CuratedQuestionDef[] = [
  // --- CODING QUESTIONS ---
  {
    prompt:
      "Given an array of integers `nums` and an integer `target`, return indices of the two numbers such that they add up to `target`. You may assume that each input would have exactly one solution, and you may not use the same element twice. Return the indices in increasing order.",
    topic: "Arrays & Hashing",
    difficulty: "EASY",
    type: "CODING",
    expectedKeywords: ["hash map", "hash table", "complement", "two pass", "O(n) time"],
    starterCode: "function twoSum(nums, target) {\n  // Write your solution here\n}",
    constraints: [
      "2 <= nums.length <= 10^4",
      "-10^9 <= nums[i] <= 10^9",
      "-10^9 <= target <= 10^9",
      "Only one valid answer exists.",
    ],
    examples: [
      {
        input: "nums = [2,7,11,15], target = 9",
        output: "[0,1]",
        explanation: "Because nums[0] + nums[1] == 9, we return [0, 1].",
      },
      {
        input: "nums = [3,2,4], target = 6",
        output: "[1,2]",
        explanation: "nums[1] + nums[2] == 6, so we return [1, 2].",
      },
    ],
    testCases: [
      { input: "[2,7,11,15]\n9", expectedOutput: "[0,1]" },
      { input: "[3,2,4]\n6", expectedOutput: "[1,2]" },
      { input: "[3,3]\n6", expectedOutput: "[0,1]" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["arrays", "hashing", "two-pointers"],
  },
  {
    prompt:
      "Given a string `s` containing just the characters '(', ')', '{', '}', '[' and ']', determine if the input string is valid. An input string is valid if open brackets are closed by the same type of brackets and in the correct order, and every close bracket has a corresponding open bracket.",
    topic: "Stacks & Strings",
    difficulty: "EASY",
    type: "CODING",
    expectedKeywords: ["stack", "LIFO", "bracket matching", "push", "pop", "O(n) time"],
    starterCode: "function isValid(s) {\n  // Write your solution here\n}",
    constraints: [
      "1 <= s.length <= 10^4",
      "s consists of parentheses only '()[]{}'.",
    ],
    examples: [
      {
        input: 's = "()"',
        output: "true",
        explanation: "Open bracket '(' is properly closed by ')'.",
      },
      {
        input: 's = "()[]{}"',
        output: "true",
        explanation: "All pairs are correctly closed.",
      },
      {
        input: 's = "(]"',
        output: "false",
        explanation: "Mismatched brackets.",
      },
    ],
    testCases: [
      { input: '"()"', expectedOutput: "true" },
      { input: '"()[]{}"', expectedOutput: "true" },
      { input: '"(]"', expectedOutput: "false" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["stack", "string"],
  },
  {
    prompt:
      "Given an integer array `nums`, find the subarray with the largest sum, and return its sum. A subarray is a contiguous non-empty sequence of elements within an array. Implement an algorithm with O(n) runtime complexity.",
    topic: "Dynamic Programming / Arrays",
    difficulty: "MEDIUM",
    type: "CODING",
    expectedKeywords: ["Kadane's algorithm", "dynamic programming", "contiguous subarray", "O(n) time"],
    starterCode: "function maxSubArray(nums) {\n  // Write your solution here\n}",
    constraints: [
      "1 <= nums.length <= 10^5",
      "-10^4 <= nums[i] <= 10^4",
    ],
    examples: [
      {
        input: "nums = [-2,1,-3,4,-1,2,1,-5,4]",
        output: "6",
        explanation: "The subarray [4,-1,2,1] has the largest sum 6.",
      },
      {
        input: "nums = [1]",
        output: "1",
        explanation: "Single element subarray has sum 1.",
      },
    ],
    testCases: [
      { input: "[-2,1,-3,4,-1,2,1,-5,4]", expectedOutput: "6" },
      { input: "[1]", expectedOutput: "1" },
      { input: "[5,4,-1,7,8]", expectedOutput: "23" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["arrays", "dynamic-programming", "kadane"],
  },
  {
    prompt:
      "Given an array of intervals where intervals[i] = [start_i, end_i], merge all overlapping intervals, and return an array of the non-overlapping intervals that cover all the intervals in the input.",
    topic: "Sorting & Intervals",
    difficulty: "MEDIUM",
    type: "CODING",
    expectedKeywords: ["sorting", "greedy", "intervals", "merge", "O(n log n) time"],
    starterCode: "function merge(intervals) {\n  // Write your solution here\n}",
    constraints: [
      "1 <= intervals.length <= 10^4",
      "intervals[i].length == 2",
      "0 <= start_i <= end_i <= 10^4",
    ],
    examples: [
      {
        input: "intervals = [[1,3],[2,6],[8,10],[15,18]]",
        output: "[[1,6],[8,10],[15,18]]",
        explanation: "Since intervals [1,3] and [2,6] overlap, merge them into [1,6].",
      },
    ],
    testCases: [
      { input: "[[1,3],[2,6],[8,10],[15,18]]", expectedOutput: "[[1,6],[8,10],[15,18]]" },
      { input: "[[1,4],[4,5]]", expectedOutput: "[[1,5]]" },
      { input: "[[1,4],[0,4]]", expectedOutput: "[[0,4]]" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["intervals", "sorting"],
  },
  {
    prompt:
      "Given an array of integers `height` representing an elevation map where the width of each bar is 1, compute how much water it can trap after raining.",
    topic: "Two Pointers & Dynamic Programming",
    difficulty: "HARD",
    type: "CODING",
    expectedKeywords: ["two pointers", "monotonic stack", "water trapped", "O(n) time", "O(1) space"],
    starterCode: "function trap(height) {\n  // Write your solution here\n}",
    constraints: [
      "n == height.length",
      "1 <= n <= 2 * 10^4",
      "0 <= height[i] <= 10^5",
    ],
    examples: [
      {
        input: "height = [0,1,0,2,1,0,1,3,2,1,2,1]",
        output: "6",
        explanation: "The elevation map traps 6 units of rain water.",
      },
    ],
    testCases: [
      { input: "[0,1,0,2,1,0,1,3,2,1,2,1]", expectedOutput: "6" },
      { input: "[4,2,0,3,2,5]", expectedOutput: "9" },
      { input: "[1,0,1]", expectedOutput: "1" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["two-pointers", "dynamic-programming", "hard"],
  },
  {
    prompt:
      "Design a data structure that follows the constraints of a Least Recently Used (LRU) Cache. Implement the LRUCache class with get(key) and put(key, value) operations, both running in O(1) average time complexity.",
    topic: "Data Structures - Design",
    difficulty: "HARD",
    type: "CODING",
    expectedKeywords: ["doubly linked list", "hash map", "O(1) lookup", "eviction", "head and tail"],
    starterCode: "class LRUCache {\n  constructor(capacity) {\n    this.capacity = capacity;\n  }\n  get(key) {}\n  put(key, value) {}\n}",
    constraints: [
      "1 <= capacity <= 3000",
      "0 <= key <= 10^4",
      "0 <= value <= 10^5",
      "At most 2 * 10^5 calls will be made to get and put.",
    ],
    examples: [
      {
        input: 'LRUCache(2); put(1, 1); put(2, 2); get(1); put(3, 3); get(2);',
        output: '[null, null, null, 1, null, -1]',
        explanation: 'Key 2 was evicted because key 1 was accessed before key 3 was inserted.',
      },
    ],
    testCases: [
      { input: "capacity=2; put(1,1); put(2,2); get(1)", expectedOutput: "1" },
      { input: "capacity=2; put(1,1); put(2,2); put(3,3); get(2)", expectedOutput: "-1" },
      { input: "capacity=1; put(2,1); get(2); put(3,2); get(2)", expectedOutput: "-1" },
    ],
    modes: ["DSA", "MIXED"],
    tags: ["linked-list", "hash-map", "design"],
  },

  // --- MCQ QUESTIONS ---
  {
    prompt:
      "In a relational database management system (RDBMS), what does the 'I' in the ACID properties guarantee during database transactions?",
    topic: "Database Management Systems",
    difficulty: "EASY",
    type: "MCQ",
    expectedKeywords: ["ACID", "isolation", "concurrency", "transactions"],
    options: [
      "Data is indexed automatically for rapid query execution.",
      "Transactions occur concurrently without interfering with one another's intermediate states.",
      "All operations inside a transaction are executed idempotently.",
      "Integrity constraints are enforced through foreign key relationships.",
    ],
    correctOptionIndex: 1,
    modes: ["CORE_CS", "MIXED"],
    tags: ["dbms", "acid", "sql"],
  },
  {
    prompt:
      "Which data structure is most optimal for implementing a Breadth-First Search (BFS) traversal of an unweighted graph?",
    topic: "Graph Algorithms",
    difficulty: "EASY",
    type: "MCQ",
    expectedKeywords: ["BFS", "queue", "FIFO", "graph traversal"],
    options: [
      "Stack (LIFO)",
      "Queue (FIFO)",
      "Binary Search Tree",
      "Priority Queue (Min-Heap)",
    ],
    correctOptionIndex: 1,
    modes: ["DSA", "MIXED"],
    tags: ["graphs", "bfs", "queue"],
  },
  {
    prompt:
      "In Operating Systems, what condition is NOT one of Coffman's four necessary conditions for a deadlock to occur?",
    topic: "Operating Systems - Concurrency",
    difficulty: "MEDIUM",
    type: "MCQ",
    expectedKeywords: ["deadlock", "Coffman conditions", "mutual exclusion", "preemption"],
    options: [
      "Mutual Exclusion",
      "Hold and Wait",
      "Voluntary Preemption",
      "Circular Wait",
    ],
    correctOptionIndex: 2,
    modes: ["CORE_CS", "MIXED"],
    tags: ["os", "deadlock", "concurrency"],
  },
  {
    prompt:
      "When comparing B-Trees to standard Binary Search Trees for database disk storage indexing, why are B-Trees preferred?",
    topic: "Database Systems - Indexing",
    difficulty: "MEDIUM",
    type: "MCQ",
    expectedKeywords: ["B-Tree", "disk I/O", "block size", "branching factor"],
    options: [
      "B-Trees have higher tree height, reducing disk cache pressure.",
      "B-Trees have a higher branching factor, significantly reducing disk I/O seek operations.",
      "B-Trees only store integer primary keys, keeping records compressed.",
      "B-Trees avoid using disk blocks and operate entirely in RAM.",
    ],
    correctOptionIndex: 1,
    modes: ["CORE_CS", "MIXED"],
    tags: ["dbms", "indexing", "b-tree"],
  },
  {
    prompt:
      "In the TCP 3-way handshake connection establishment protocol, what sequence of packets is exchanged between client and server?",
    topic: "Computer Networks - Transport Layer",
    difficulty: "MEDIUM",
    type: "MCQ",
    expectedKeywords: ["TCP", "handshake", "SYN", "ACK", "transport layer"],
    options: [
      "SYN -> SYN-ACK -> ACK",
      "ACK -> SYN -> ACK",
      "SYN -> ACK -> FIN",
      "CONNECT -> ACCEPT -> READY",
    ],
    correctOptionIndex: 0,
    modes: ["CORE_CS", "MIXED"],
    tags: ["networking", "tcp", "handshake"],
  },
  {
    prompt:
      "In distributed systems, which trade-off is established by Brewer's CAP Theorem for network partitioned environments?",
    topic: "Distributed Systems - CAP Theorem",
    difficulty: "HARD",
    type: "MCQ",
    expectedKeywords: ["CAP theorem", "consistency", "availability", "partition tolerance"],
    options: [
      "A distributed system can guarantee Consistency, Availability, and Performance simultaneously.",
      "During a network partition, a distributed system must choose between Consistency and Availability.",
      "Partition tolerance can be eliminated by using faster network switches.",
      "Eventual consistency eliminates latency completely in multi-region clusters.",
    ],
    correctOptionIndex: 1,
    modes: ["CORE_CS", "MIXED"],
    tags: ["distributed-systems", "cap-theorem", "system-design"],
  },

  // --- TEXT / CONCEPTUAL QUESTIONS ---
  {
    prompt:
      "Explain the JavaScript Event Loop mechanism. Detail how the Call Stack, Web APIs, Microtask Queue (Promises), and Macrotask Queue (setTimeout/setInterval) interact when executing asynchronous code.",
    topic: "JavaScript Runtime & Asynchrony",
    difficulty: "MEDIUM",
    type: "TEXT",
    expectedKeywords: [
      "call stack",
      "event loop",
      "microtask queue",
      "macrotask queue",
      "Promise",
      "process.nextTick",
      "setTimeout",
      "single threaded",
    ],
    modes: ["PROJECT", "MIXED"],
    tags: ["javascript", "node", "async", "event-loop"],
  },
  {
    prompt:
      "Explain the fundamental differences between Process and Thread in operating systems. How do memory isolation, context switching overhead, and inter-process communication (IPC) differ between them?",
    topic: "Operating Systems - Processes & Threads",
    difficulty: "EASY",
    type: "TEXT",
    expectedKeywords: [
      "process",
      "thread",
      "address space",
      "virtual memory",
      "context switch",
      "IPC",
      "shared memory",
      "overhead",
    ],
    modes: ["CORE_CS", "MIXED"],
    tags: ["os", "process", "thread", "concurrency"],
  },
  {
    prompt:
      "How does indexing work in relational databases (e.g., PostgreSQL or MySQL)? Compare clustered vs. non-clustered indexes, and discuss situations where adding an index could negatively impact performance.",
    topic: "Database Management - Index Optimization",
    difficulty: "MEDIUM",
    type: "TEXT",
    expectedKeywords: [
      "B+ Tree",
      "clustered index",
      "non-clustered index",
      "write amplification",
      "table scan",
      "lookup overhead",
      "INSERT/UPDATE overhead",
    ],
    modes: ["CORE_CS", "PROJECT", "MIXED"],
    tags: ["dbms", "sql", "indexing", "performance"],
  },
  {
    prompt:
      "Describe how React's Virtual DOM and reconciliation algorithm (Fiber) work. How does React determine which DOM nodes to update, and why are unique, stable `key` props essential when rendering lists?",
    topic: "Frontend - React Internals",
    difficulty: "MEDIUM",
    type: "TEXT",
    expectedKeywords: [
      "virtual DOM",
      "reconciliation",
      "Fiber architecture",
      "diffing algorithm",
      "key prop",
      "re-rendering",
      "commit phase",
    ],
    modes: ["PROJECT", "MIXED"],
    tags: ["react", "frontend", "virtual-dom"],
  },
  {
    prompt:
      "Describe the architectural trade-offs between Monolithic and Microservice architectures. What challenges emerge around data consistency, inter-service communication (REST vs. gRPC vs. message queues), and observability?",
    topic: "System Architecture & Microservices",
    difficulty: "HARD",
    type: "TEXT",
    expectedKeywords: [
      "monolith",
      "microservices",
      "distributed tracing",
      "eventual consistency",
      "network latency",
      "message broker",
      "Saga pattern",
      "service mesh",
    ],
    modes: ["PROJECT", "MIXED"],
    tags: ["system-design", "microservices", "architecture"],
  },

  // --- SYSTEM DESIGN QUESTIONS ---
  {
    prompt:
      "Design a highly available and scalable URL Shortening service (like TinyURL or Bitly). Outline the API endpoints, database schema, unique hash generation strategy (Base62 vs. pre-generated keys), caching layer (Redis), and rate limiting strategy.",
    topic: "System Design - URL Shortener",
    difficulty: "MEDIUM",
    type: "SYSTEM_DESIGN",
    expectedKeywords: [
      "Base62 encoding",
      "MD5/SHA256 hash",
      "collisions",
      "Redis caching",
      "NoSQL / RDBMS schema",
      "read-heavy traffic",
      "rate limiting",
      "load balancer",
    ],
    modes: ["MIXED", "PROJECT"],
    tags: ["system-design", "caching", "scalability"],
  },
  {
    prompt:
      "Design a real-time Notification System capable of delivering push notifications, emails, and SMS to millions of daily active users. Discuss message queue decoupling (Kafka/RabbitMQ), deduplication, user preferences, and graceful retry mechanisms.",
    topic: "System Design - Notification Engine",
    difficulty: "HARD",
    type: "SYSTEM_DESIGN",
    expectedKeywords: [
      "message queue",
      "Kafka",
      "RabbitMQ",
      "rate limiting",
      "idempotency",
      "dead letter queue",
      "priority queues",
      "APNs / FCM",
    ],
    modes: ["MIXED", "PROJECT"],
    tags: ["system-design", "distributed-systems", "queues"],
  },
];

export function generateFallbackQuestions(
  request: QuestionGenerationRequest
): QuestionGenerationResponse {
  const reqType = request.type;
  const reqDiff = request.difficulty;
  const reqMode = request.mode || "MIXED";
  const count = Math.min(Math.max(Number(request.numberOfQuestions || 1), 1), 10);
  const skillsLower = (request.skills || []).map((s) => s.toLowerCase());

  // 1. Filter candidates matching type
  let candidates = CURATED_QUESTIONS.filter((q) => q.type === reqType);

  if (candidates.length === 0) {
    // If no matching type in curated, take any
    candidates = [...CURATED_QUESTIONS];
  }

  // 2. Score candidates by relevance
  const scored = candidates.map((q) => {
    let score = 0;
    if (q.difficulty === reqDiff) score += 3;
    if (q.modes.includes(reqMode as any)) score += 2;
    for (const skill of skillsLower) {
      if (q.tags.some((tag) => tag.includes(skill) || skill.includes(tag))) {
        score += 4;
      }
      if (q.prompt.toLowerCase().includes(skill)) {
        score += 2;
      }
    }
    return { q, score };
  });

  scored.sort((a, b) => b.score - a.score);

  function toGeneratedQuestion(
    q: CuratedQuestionDef,
    overridePrompt?: string,
    overrideDifficulty?: Difficulty,
    overrideType?: InterviewType
  ): GeneratedQuestion {
    const type = overrideType || q.type;
    const difficulty = overrideDifficulty || q.difficulty;
    const prompt = overridePrompt || q.prompt;
    const topic = q.topic || "Computer Science";
    const expectedKeywords = q.expectedKeywords || [];

    if (type === "CODING") {
      return {
        prompt,
        topic,
        difficulty,
        type: "CODING",
        expectedKeywords,
        constraints: q.constraints && q.constraints.length > 0 ? q.constraints : ["1 <= N <= 10^5"],
        examples: q.examples && q.examples.length > 0 ? q.examples : [{ input: "sample", output: "sample" }],
        testCases: (q.testCases && q.testCases.length > 0 ? q.testCases : [{ input: "sample", expectedOutput: "sample" }]).map((tc) => ({
          input: tc.input,
          expectedOutput: tc.expectedOutput,
        })),
      };
    }

    if (type === "MCQ") {
      return {
        prompt,
        topic,
        difficulty,
        type: "MCQ",
        expectedKeywords,
        options: q.options && q.options.length === 4 ? q.options : ["Option A", "Option B", "Option C", "Option D"],
        correctOptionIndex: q.correctOptionIndex ?? 0,
      };
    }

    if (type === "SYSTEM_DESIGN") {
      return {
        prompt,
        topic,
        difficulty,
        type: "SYSTEM_DESIGN",
        expectedKeywords,
      };
    }

    return {
      prompt,
      topic,
      difficulty,
      type: "TEXT",
      expectedKeywords,
    };
  }

  const selectedList: GeneratedQuestion[] = [];
  const usedPrompts = new Set<string>();

  for (const { q } of scored) {
    if (selectedList.length >= count) break;
    if (!usedPrompts.has(q.prompt)) {
      usedPrompts.add(q.prompt);
      selectedList.push(toGeneratedQuestion(q));
    }
  }

  // If still need more, duplicate-variation fill with guaranteed uniqueness
  let index = 1;
  while (selectedList.length < count && CURATED_QUESTIONS.length > 0) {
    const base = CURATED_QUESTIONS[index % CURATED_QUESTIONS.length]!;
    const uniquePrompt = `${base.prompt} (Variant ${index + 1}: Analyze alternative trade-offs for ${request.role})`;
    selectedList.push(toGeneratedQuestion(base, uniquePrompt, reqDiff, reqType));
    index++;
  }

  return {
    questions: selectedList.slice(0, count),
  };
}
