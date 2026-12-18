import { describe, it, expect } from 'vitest';
import {
  getProblemDriverCode,
  getProblemExamples,
  getProblemConstraints,
} from '../utils/problemTemplates';

describe('problemTemplates', () => {
  it('generates domain-specific templates instead of Two Sum fallback for non-Two-Sum problems', () => {
    const problems = [
      { title: 'Binary Search', prompt: 'Given a sorted array nums, search target using binary search.', difficulty: 'EASY', topic: 'Binary Search' },
      { title: 'Reverse a Linked List', prompt: 'Given head of a singly linked list, reverse it.', difficulty: 'EASY', topic: 'Linked List' },
      { title: 'Maximum Depth of Binary Tree', prompt: 'Find the maximum depth of a binary tree.', difficulty: 'EASY', topic: 'Trees' },
      { title: 'Number of Islands', prompt: 'Count islands in a 2D grid using DFS or BFS.', difficulty: 'MEDIUM', topic: 'Graphs' },
      { title: 'Subsets', prompt: 'Return all possible subsets (the power set) via recursion/backtracking.', difficulty: 'MEDIUM', topic: 'Recursion' },
    ];

    for (const q of problems) {
      for (const monacoLang of ['javascript', 'python', 'cpp', 'java']) {
        const code = getProblemDriverCode(q, { monacoLang });
        expect(code).toBeTruthy();
        expect(code.toLowerCase()).not.toContain('twosum');
      }
      const examples = getProblemExamples(q);
      expect(Array.isArray(examples) && examples.length > 0).toBe(true);
      const constraints = getProblemConstraints(q);
      expect(Array.isArray(constraints) && constraints.length > 0).toBe(true);
    }
  });

  it('uses explicit question examples when already provided on the question object', () => {
    const q = {
      title: 'Custom Problem',
      examples: [{ input: 'x = 5', output: '10', explanation: 'Doubled' }],
    };
    const examples = getProblemExamples(q);
    expect(examples[0].output).toBe('10');
  });
});
