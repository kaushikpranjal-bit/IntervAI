/**
 * Curated Problem Driver Code & Example Registry for DSA Problems
 * Provides problem-specific driver code, test harnesses, and example cases
 * for in-platform execution across JavaScript, Python, C++, and Java.
 */

const CURATED_PROBLEMS = {
  'non-overlapping intervals': {
    funcName: 'eraseOverlapIntervals',
    paramName: 'intervals',
    jsSignature: 'function eraseOverlapIntervals(intervals)',
    pySignature: 'def erase_overlap_intervals(intervals):',
    cppSignature: 'int eraseOverlapIntervals(vector<vector<int>>& intervals)',
    javaSignature: 'public static int eraseOverlapIntervals(int[][] intervals)',
    sampleInput: '[[1, 2], [2, 3], [3, 4], [1, 3]]',
    expectedOutput: '1',
    jsSample: '[[1, 2], [2, 3], [3, 4], [1, 3]]',
    pySample: '[[1, 2], [2, 3], [3, 4], [1, 3]]',
    cppSample: '{{1, 2}, {2, 3}, {3, 4}, {1, 3}}',
    javaSample: 'new int[][]{{1, 2}, {2, 3}, {3, 4}, {1, 3}}',
    examples: [
      {
        input: 'intervals = [[1,2],[2,3],[3,4],[1,3]]',
        output: '1',
        explanation: 'Removing [1,3] leaves [1,2], [2,3], and [3,4] non-overlapping.'
      },
      {
        input: 'intervals = [[1,2],[1,2],[1,2]]',
        output: '2',
        explanation: 'You need to remove two [1,2] to make the rest of the intervals non-overlapping.'
      }
    ],
    constraints: [
      '1 <= intervals.length <= 10^5',
      'intervals[i].length == 2',
      '-5 * 10^4 <= start_i < end_i <= 5 * 10^4'
    ]
  },
  'two sum': {
    funcName: 'twoSum',
    paramName: 'nums, target',
    jsSignature: 'function twoSum(nums, target)',
    pySignature: 'def two_sum(nums, target):',
    cppSignature: 'vector<int> twoSum(vector<int>& nums, int target)',
    javaSignature: 'public static int[] twoSum(int[] nums, int target)',
    sampleInput: '[2, 7, 11, 15], 9',
    expectedOutput: '[0, 1]',
    jsSample: '[2, 7, 11, 15], 9',
    pySample: '[2, 7, 11, 15], 9',
    cppSample: '{2, 7, 11, 15}, 9',
    javaSample: 'new int[]{2, 7, 11, 15}, 9',
    examples: [
      {
        input: 'nums = [2, 7, 11, 15], target = 9',
        output: '[0, 1]',
        explanation: 'Because nums[0] + nums[1] == 9, we return [0, 1].'
      },
      {
        input: 'nums = [3, 2, 4], target = 6',
        output: '[1, 2]',
        explanation: 'Because nums[1] + nums[2] == 6, we return [1, 2].'
      }
    ],
    constraints: [
      '2 <= nums.length <= 10^4',
      '-10^9 <= nums[i] <= 10^9',
      '-10^9 <= target <= 10^9',
      'Only one valid answer exists.'
    ]
  },
  'jump game': {
    funcName: 'canJump',
    paramName: 'nums',
    jsSignature: 'function canJump(nums)',
    pySignature: 'def can_jump(nums):',
    cppSignature: 'bool canJump(vector<int>& nums)',
    javaSignature: 'public static boolean canJump(int[] nums)',
    sampleInput: '[2, 3, 1, 1, 4]',
    expectedOutput: 'true',
    jsSample: '[2, 3, 1, 1, 4]',
    pySample: '[2, 3, 1, 1, 4]',
    cppSample: '{2, 3, 1, 1, 4}',
    javaSample: 'new int[]{2, 3, 1, 1, 4}',
    examples: [
      {
        input: 'nums = [2, 3, 1, 1, 4]',
        output: 'true',
        explanation: 'Jump 1 step from index 0 to 1, then 3 steps to the last index.'
      },
      {
        input: 'nums = [3, 2, 1, 0, 4]',
        output: 'false',
        explanation: 'You will always arrive at index 3 no matter what. Its maximum jump length is 0.'
      }
    ],
    constraints: [
      '1 <= nums.length <= 10^4',
      '0 <= nums[i] <= 10^5'
    ]
  },
  'best time to buy and sell stock': {
    funcName: 'maxProfit',
    paramName: 'prices',
    jsSignature: 'function maxProfit(prices)',
    pySignature: 'def max_profit(prices):',
    cppSignature: 'int maxProfit(vector<int>& prices)',
    javaSignature: 'public static int maxProfit(int[] prices)',
    sampleInput: '[7, 1, 5, 3, 6, 4]',
    expectedOutput: '5',
    jsSample: '[7, 1, 5, 3, 6, 4]',
    pySample: '[7, 1, 5, 3, 6, 4]',
    cppSample: '{7, 1, 5, 3, 6, 4}',
    javaSample: 'new int[]{7, 1, 5, 3, 6, 4}',
    examples: [
      {
        input: 'prices = [7, 1, 5, 3, 6, 4]',
        output: '5',
        explanation: 'Buy on day 2 (price = 1) and sell on day 5 (price = 6), profit = 6 - 1 = 5.'
      }
    ],
    constraints: [
      '1 <= prices.length <= 10^5',
      '0 <= prices[i] <= 10^4'
    ]
  },
  'merge overlapping subintervals': {
    funcName: 'mergeIntervals',
    paramName: 'intervals',
    jsSignature: 'function mergeIntervals(intervals)',
    pySignature: 'def merge_intervals(intervals):',
    cppSignature: 'vector<vector<int>> mergeIntervals(vector<vector<int>>& intervals)',
    javaSignature: 'public static int[][] mergeIntervals(int[][] intervals)',
    sampleInput: '[[1, 3], [2, 6], [8, 10], [15, 18]]',
    expectedOutput: '[[1, 6], [8, 10], [15, 18]]',
    jsSample: '[[1, 3], [2, 6], [8, 10], [15, 18]]',
    pySample: '[[1, 3], [2, 6], [8, 10], [15, 18]]',
    cppSample: '{{1, 3}, {2, 6}, {8, 10}, {15, 18}}',
    javaSample: 'new int[][]{{1, 3}, {2, 6}, {8, 10}, {15, 18}}',
    examples: [
      {
        input: 'intervals = [[1,3],[2,6],[8,10],[15,18]]',
        output: '[[1,6],[8,10],[15,18]]',
        explanation: 'Since intervals [1,3] and [2,6] overlap, merge them into [1,6].'
      }
    ],
    constraints: [
      '1 <= intervals.length <= 10^4',
      'intervals[i].length == 2',
      '0 <= start_i <= end_i <= 10^4'
    ]
  },
  'set matrix zeroes': {
    funcName: 'setZeroes',
    paramName: 'matrix',
    jsSignature: 'function setZeroes(matrix)',
    pySignature: 'def set_zeroes(matrix):',
    cppSignature: 'void setZeroes(vector<vector<int>>& matrix)',
    javaSignature: 'public static void setZeroes(int[][] matrix)',
    sampleInput: '[[1, 1, 1], [1, 0, 1], [1, 1, 1]]',
    expectedOutput: '[[1, 0, 1], [0, 0, 0], [1, 0, 1]]',
    jsSample: '[[1, 1, 1], [1, 0, 1], [1, 1, 1]]',
    pySample: '[[1, 1, 1], [1, 0, 1], [1, 1, 1]]',
    cppSample: '{{1, 1, 1}, {1, 0, 1}, {1, 1, 1}}',
    javaSample: 'new int[][]{{1, 1, 1}, {1, 0, 1}, {1, 1, 1}}',
    examples: [
      {
        input: 'matrix = [[1,1,1],[1,0,1],[1,1,1]]',
        output: '[[1,0,1],[0,0,0],[1,0,1]]',
        explanation: 'Element at row 1, col 1 is 0, so set entire row 1 and col 1 to 0.'
      }
    ],
    constraints: [
      'm == matrix.length',
      'n == matrix[0].length',
      '1 <= m, n <= 200'
    ]
  },
  "kadane's algorithm - maximum subarray": {
    funcName: 'maxSubArray',
    paramName: 'nums',
    jsSignature: 'function maxSubArray(nums)',
    pySignature: 'def max_sub_array(nums):',
    cppSignature: 'int maxSubArray(vector<int>& nums)',
    javaSignature: 'public static int maxSubArray(int[] nums)',
    sampleInput: '[-2, 1, -3, 4, -1, 2, 1, -5, 4]',
    expectedOutput: '6',
    jsSample: '[-2, 1, -3, 4, -1, 2, 1, -5, 4]',
    pySample: '[-2, 1, -3, 4, -1, 2, 1, -5, 4]',
    cppSample: '{-2, 1, -3, 4, -1, 2, 1, -5, 4}',
    javaSample: 'new int[]{-2, 1, -3, 4, -1, 2, 1, -5, 4}',
    examples: [
      {
        input: 'nums = [-2, 1, -3, 4, -1, 2, 1, -5, 4]',
        output: '6',
        explanation: 'The contiguous subarray [4, -1, 2, 1] has the largest sum = 6.'
      }
    ],
    constraints: [
      '1 <= nums.length <= 10^5',
      '-10^4 <= nums[i] <= 10^4'
    ]
  },
  'valid parentheses': {
    funcName: 'isValid',
    paramName: 's',
    jsSignature: 'function isValid(s)',
    pySignature: 'def is_valid(s):',
    cppSignature: 'bool isValid(string s)',
    javaSignature: 'public static boolean isValid(String s)',
    sampleInput: '"()[]{}"',
    expectedOutput: 'true',
    jsSample: '"()[]{}"',
    pySample: '"()[]{}"',
    cppSample: '"()[]{}"',
    javaSample: '"()[]{}"',
    examples: [
      {
        input: 's = "()[]{}"',
        output: 'true',
        explanation: 'Every open bracket is closed by the same type of bracket in the correct order.'
      },
      {
        input: 's = "(]"',
        output: 'false',
        explanation: 'Opening bracket does not match closing bracket.'
      }
    ],
    constraints: [
      '1 <= s.length <= 10^4',
      's consists of parentheses only "()[]{}"'
    ]
  },
  'trapping rain water': {
    funcName: 'trap',
    paramName: 'height',
    jsSignature: 'function trap(height)',
    pySignature: 'def trap(height):',
    cppSignature: 'int trap(vector<int>& height)',
    javaSignature: 'public static int trap(int[] height)',
    sampleInput: '[0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]',
    expectedOutput: '6',
    jsSample: '[0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]',
    pySample: '[0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]',
    cppSample: '{0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1}',
    javaSample: 'new int[]{0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1}',
    examples: [
      {
        input: 'height = [0,1,0,2,1,0,1,3,2,1,2,1]',
        output: '6',
        explanation: '6 units of rain water are trapped between elevation bars.'
      }
    ],
    constraints: [
      'n == height.length',
      '1 <= n <= 2 * 10^4',
      '0 <= height[i] <= 10^5'
    ]
  },
  'climbing stairs': {
    funcName: 'climbStairs',
    paramName: 'n',
    jsSignature: 'function climbStairs(n)',
    pySignature: 'def climb_stairs(n):',
    cppSignature: 'int climbStairs(int n)',
    javaSignature: 'public static int climbStairs(int n)',
    sampleInput: '3',
    expectedOutput: '3',
    jsSample: '3',
    pySample: '3',
    cppSample: '3',
    javaSample: '3',
    examples: [
      {
        input: 'n = 3',
        output: '3',
        explanation: 'Three ways to climb: (1+1+1), (1+2), (2+1).'
      }
    ],
    constraints: [
      '1 <= n <= 45'
    ]
  },
  'coin change': {
    funcName: 'coinChange',
    paramName: 'coins, amount',
    jsSignature: 'function coinChange(coins, amount)',
    pySignature: 'def coin_change(coins, amount):',
    cppSignature: 'int coinChange(vector<int>& coins, int amount)',
    javaSignature: 'public static int coinChange(int[] coins, int amount)',
    sampleInput: '[1, 2, 5], 11',
    expectedOutput: '3',
    jsSample: '[1, 2, 5], 11',
    pySample: '[1, 2, 5], 11',
    cppSample: '{1, 2, 5}, 11',
    javaSample: 'new int[]{1, 2, 5}, 11',
    examples: [
      {
        input: 'coins = [1, 2, 5], amount = 11',
        output: '3',
        explanation: '11 = 5 + 5 + 1 (3 coins total).'
      }
    ],
    constraints: [
      '1 <= coins.length <= 12',
      '1 <= coins[i] <= 2^31 - 1',
      '0 <= amount <= 10^4'
    ]
  },
  'binary search': {
    funcName: 'search',
    paramName: 'nums, target',
    jsSignature: 'function search(nums, target)',
    pySignature: 'def search(nums, target):',
    cppSignature: 'int search(vector<int>& nums, int target)',
    javaSignature: 'public static int search(int[] nums, int target)',
    sampleInput: '[-1, 0, 3, 5, 9, 12], 9',
    expectedOutput: '4',
    jsSample: '[-1, 0, 3, 5, 9, 12], 9',
    pySample: '[-1, 0, 3, 5, 9, 12], 9',
    cppSample: '{-1, 0, 3, 5, 9, 12}, 9',
    javaSample: 'new int[]{-1, 0, 3, 5, 9, 12}, 9',
    examples: [{ input: 'nums = [-1,0,3,5,9,12], target = 9', output: '4', explanation: '9 exists in nums and its index is 4.' }],
    constraints: ['1 <= nums.length <= 10^4', 'All integers in nums are unique and sorted in ascending order.']
  },
  'reverse a linked list': {
    funcName: 'reverseList',
    paramName: 'head',
    jsSignature: 'function reverseList(head)',
    pySignature: 'def reverse_list(head):',
    cppSignature: 'ListNode* reverseList(ListNode* head)',
    javaSignature: 'public static ListNode reverseList(ListNode head)',
    sampleInput: '[1, 2, 3, 4, 5]',
    expectedOutput: '[5, 4, 3, 2, 1]',
    jsSample: '[1, 2, 3, 4, 5]',
    pySample: '[1, 2, 3, 4, 5]',
    cppSample: '{1, 2, 3, 4, 5}',
    javaSample: 'new int[]{1, 2, 3, 4, 5}',
    examples: [{ input: 'head = [1,2,3,4,5]', output: '[5,4,3,2,1]', explanation: 'Reversing pointers produces [5,4,3,2,1].' }],
    constraints: ['The number of nodes in the list is in the range [0, 5000].']
  },
  'maximum depth of binary tree': {
    funcName: 'maxDepth',
    paramName: 'root',
    jsSignature: 'function maxDepth(root)',
    pySignature: 'def max_depth(root):',
    cppSignature: 'int maxDepth(TreeNode* root)',
    javaSignature: 'public static int maxDepth(TreeNode root)',
    sampleInput: '[3, 9, 20, null, null, 15, 7]',
    expectedOutput: '3',
    jsSample: '[3, 9, 20, null, null, 15, 7]',
    pySample: '[3, 9, 20, None, None, 15, 7]',
    cppSample: '{3, 9, 20}',
    javaSample: 'new int[]{3, 9, 20}',
    examples: [{ input: 'root = [3,9,20,null,null,15,7]', output: '3', explanation: 'Longest root-to-leaf path has 3 nodes.' }],
    constraints: ['The number of nodes in the tree is in the range [0, 10^4].']
  },
  'number of islands': {
    funcName: 'numIslands',
    paramName: 'grid',
    jsSignature: 'function numIslands(grid)',
    pySignature: 'def num_islands(grid):',
    cppSignature: 'int numIslands(vector<vector<char>>& grid)',
    javaSignature: 'public static int numIslands(char[][] grid)',
    sampleInput: '[["1","1","0"],["1","1","0"],["0","0","1"]]',
    expectedOutput: '2',
    jsSample: '[["1","1","0"],["1","1","0"],["0","0","1"]]',
    pySample: '[["1","1","0"],["1","1","0"],["0","0","1"]]',
    cppSample: '{{1,1,0},{1,1,0},{0,0,1}}',
    javaSample: 'new int[][]{{1,1,0},{1,1,0},{0,0,1}}',
    examples: [{ input: 'grid = [["1","1","0"],["1","1","0"],["0","0","1"]]', output: '2', explanation: 'Two disconnected land components.' }],
    constraints: ['1 <= m, n <= 300']
  },
  'subsets': {
    funcName: 'subsets',
    paramName: 'nums',
    jsSignature: 'function subsets(nums)',
    pySignature: 'def subsets(nums):',
    cppSignature: 'vector<vector<int>> subsets(vector<int>& nums)',
    javaSignature: 'public static List<List<Integer>> subsets(int[] nums)',
    sampleInput: '[1, 2, 3]',
    expectedOutput: '[[],[1],[2],[1,2],[3],[1,3],[2,3],[1,2,3]]',
    jsSample: '[1, 2, 3]',
    pySample: '[1, 2, 3]',
    cppSample: '{1, 2, 3}',
    javaSample: 'new int[]{1, 2, 3}',
    examples: [{ input: 'nums = [1,2,3]', output: '[[],[1],[2],[1,2],[3],[1,3],[2,3],[1,2,3]]', explanation: '2^3 = 8 subsets.' }],
    constraints: ['1 <= nums.length <= 10', 'All numbers of nums are unique.']
  }
};

/**
 * Normalizes title string for dictionary matching
 */
const normalizeTitle = (title) => {
  return String(title || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
};

/**
 * Converts a problem title to a camelCase function name
 */
const toCamelCase = (str) => {
  const words = String(str || '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'solve';
  return words
    .map((w, i) => (i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join('');
};

/**
 * Converts a problem title to a snake_case function name
 */
const toSnakeCase = (str) => {
  const words = String(str || '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'solve';
  return words.map((w) => w.toLowerCase()).join('_');
};

/**
 * Generates language-specific executable starter code and driver harness
 * tailored specifically to the given question.
 */
export const getProblemDriverCode = (question, language = {}) => {
  const title = question?.title || 'Coding Problem';
  const topic = question?.topic || 'Algorithms';
  const difficulty = question?.difficulty || 'Medium';
  const prompt = question?.prompt || 'Implement the optimal solution.';

  const normKey = normalizeTitle(title);
  const matched = CURATED_PROBLEMS[normKey];

  const langKey = (language?.monacoLang || language?.extension || 'javascript').toLowerCase();

  // 1. Python
  if (langKey === 'python' || langKey === 'py') {
    const fnName = matched?.funcName ? toSnakeCase(matched.funcName) : toSnakeCase(title);
    const param = matched?.paramName || 'nums';
    const sample = matched?.pySample || '[1, 2, 3, 4]';
    const expected = matched?.expectedOutput ? ` # Expected: ${matched.expectedOutput}` : '';

    return `"""
Problem: ${title}
Topic: ${topic} | Difficulty: ${difficulty}

${prompt}
"""

def ${fnName}(${param}):
    # TODO: Implement your solution logic here
    pass

# ==========================================
# Driver Code for In-Platform Execution
# ==========================================
if __name__ == "__main__":
    sample_input = ${sample}
    print(f"Executing ${title}...")
    print(f"Input: {sample_input}")
    result = ${fnName}(sample_input)
    print(f"Output: {result}${expected}")
`;
  }

  // 2. C++
  if (langKey === 'cpp' || langKey === 'c++') {
    const fnName = matched?.funcName || toCamelCase(title);
    const sample = matched?.cppSample || '{1, 2, 3, 4}';

    return `// Problem: ${title}
// Topic: ${topic} | Difficulty: ${difficulty}

#include <iostream>
#include <vector>
#include <string>
#include <algorithm>

using namespace std;

class Solution {
public:
    int ${fnName}(vector<int>& nums) {
        // TODO: Implement your solution logic here
        return 0;
    }
};

// ==========================================
// Driver Code for In-Platform Execution
// ==========================================
int main() {
    Solution sol;
    cout << "Executing ${title}..." << endl;
    vector<int> testInput = ${sample};
    cout << "Input loaded successfully." << endl;
    int result = sol.${fnName}(testInput);
    cout << "Output: " << result << endl;
    return 0;
}
`;
  }

  // 3. Java
  if (langKey === 'java') {
    const fnName = matched?.funcName || toCamelCase(title);
    const sample = matched?.javaSample || 'new int[]{1, 2, 3, 4}';

    return `// Problem: ${title}
// Topic: ${topic} | Difficulty: ${difficulty}

import java.util.*;

public class Main {
    public static int ${fnName}(int[] nums) {
        // TODO: Implement your solution logic here
        return 0;
    }

    // ==========================================
    // Driver Code for In-Platform Execution
    // ==========================================
    public static void main(String[] args) {
        System.out.println("Executing ${title}...");
        int[] testInput = ${sample};
        int result = ${fnName}(testInput);
        System.out.println("Output: " + result);
    }
}
`;
  }

  // 4. Default: JavaScript / TypeScript (Node.js)
  const fnName = matched?.funcName || toCamelCase(title);
  const param = matched?.paramName || 'nums';
  const sample = matched?.jsSample || '[1, 2, 3, 4]';
  const expected = matched?.expectedOutput ? ` // Expected: ${matched.expectedOutput}` : '';

  return `/**
 * Problem: ${title}
 * Topic: ${topic} | Difficulty: ${difficulty}
 *
 * ${prompt}
 *
 * @param {*} ${param}
 * @return {*}
 */
function ${fnName}(${param}) {
  // TODO: Implement your solution logic here
  return null;
}

// ==========================================
// Driver Code for In-Platform Execution
// ==========================================
function main() {
  const sampleInput = ${sample};
  console.log("Executing ${title}...");
  console.log("Input:", JSON.stringify(sampleInput));
  const result = ${fnName}(sampleInput);
  console.log("Output:", JSON.stringify(result));${expected}
}

main();
`;
};

/**
 * Returns accurate problem examples for description rendering.
 * Avoids fallback to unrelated problems like Two Sum.
 */
export const getProblemExamples = (question) => {
  if (Array.isArray(question?.examples) && question.examples.length > 0) {
    return question.examples;
  }

  const normKey = normalizeTitle(question?.title);
  if (CURATED_PROBLEMS[normKey]?.examples) {
    return CURATED_PROBLEMS[normKey].examples;
  }

  // Fallback derived strictly from the problem's own title/prompt
  return [
    {
      input: `${toCamelCase(question?.title || 'solve')}(inputData)`,
      output: 'Expected value according to problem constraints',
      explanation: `Implement the algorithmic logic for "${question?.title || 'this problem'}" and run test cases using the built-in driver harness.`
    }
  ];
};

/**
 * Returns accurate constraints for the problem.
 */
export const getProblemConstraints = (question) => {
  if (Array.isArray(question?.constraints) && question.constraints.length > 0) {
    return question.constraints;
  }

  const normKey = normalizeTitle(question?.title);
  if (CURATED_PROBLEMS[normKey]?.constraints) {
    return CURATED_PROBLEMS[normKey].constraints;
  }

  return [
    'Memory Limit: 256 MB',
    'Time Limit: 2.0 seconds',
    'Standard execution with Judge0 runtime'
  ];
};
