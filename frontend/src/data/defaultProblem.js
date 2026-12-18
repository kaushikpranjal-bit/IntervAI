export const DEFAULT_PROBLEM = {
  id: 'two-sum',
  title: 'Two Sum',
  difficulty: 'Easy',
  category: 'Data Structures',
  description:
    'Given an array of integers nums and an integer target, return the indices of the two numbers such that they add up to target.',
  examples: [
    {
      input: 'nums = [2,7,11,15], target = 9',
      output: '[0,1]',
      explanation: 'nums[0] + nums[1] = 2 + 7 = 9.'
    },
    {
      input: 'nums = [3,2,4], target = 6',
      output: '[1,2]',
      explanation: 'nums[1] + nums[2] = 2 + 4 = 6.'
    }
  ],
  constraints: [
    '2 <= nums.length <= 10^4',
    '-10^9 <= nums[i] <= 10^9',
    '-10^9 <= target <= 10^9',
    'Only one valid answer exists.'
  ],
  testCases: [
    {
      input: '[2,7,11,15]\\n9',
      expectedOutput: '[0,1]'
    },
    {
      input: '[3,2,4]\\n6',
      expectedOutput: '[1,2]'
    }
  ]
};

export const DEFAULT_CODE = {
  javascript: `function twoSum(nums, target) {
  // Write your solution here and return the answer
  return [];
}
`,

  python: `def two_sum(nums, target):
    # Write your solution here and return the answer
    return []
`,

  cpp: `class Solution {
public:
  vector<int> twoSum(vector<int>& nums, int target) {
    // Write your solution here and return the answer
    return {};
  }
};
`,

  typescript: `function twoSum(nums: number[], target: number): number[] {
  // Write your solution here and return the answer
  return [];
}
`,

  java: `class Solution {
  public int[] twoSum(int[] nums, int target) {
    // Write your solution here and return the answer
    return new int[] {};
  }
}
`,

  c: `#include <stdio.h>

int main() {
  // Read the input with scanf and print the answer with printf
  return 0;
}
`
};

const GENERIC_CODE = {
  javascript: `function solve(input) {
  // Rename the parameters to match the question, then return the answer
  return null;
}
`,

  python: `def solve(data):
    # Rename the parameters to match the question, then return the answer
    return None
`,

  cpp: `class Solution {
public:
  // Change the types and parameters to match the question, then return the answer
  int solve(vector<int>& nums) {
    return 0;
  }
};
`,

  typescript: `function solve(input: any): any {
  // Rename the parameters to match the question, then return the answer
  return null;
}
`,

  java: `class Solution {
  // Change the types and parameters to match the question, then return the answer
  public int solve(int[] nums) {
    return 0;
  }
}
`,

  c: DEFAULT_CODE.c
};

export const getDefaultCode = (language, question) => {
  const isTwoSum = !question || /two\s*sum/i.test(question.title || '');
  const templates = isTwoSum ? DEFAULT_CODE : GENERIC_CODE;
  return templates[language] || templates.javascript;
};
