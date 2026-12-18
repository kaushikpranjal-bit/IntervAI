import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Code2, Plus, Search, Play, Trash2 } from 'lucide-react';
import questionApi from '../api/questionApi';
import { useAuth } from '../context/AuthContext';
import { toast } from '../context/ToastContext';

export default function QuestionBankPage() {
  const { isCompany, isAdmin } = useAuth();
  const canAuthor = isCompany || isAdmin;
  const navigate = useNavigate();
  const [questions, setQuestions] = useState([]);
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);

  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [topic, setTopic] = useState('Arrays & Hashing');
  const [newDifficulty, setNewDifficulty] = useState('MEDIUM');
  const [type, setType] = useState('CODING');
  const [testInput, setTestInput] = useState('2 7 11 15\n9');
  const [testOutput, setTestOutput] = useState('0 1');

  const fetchQuestions = async () => {
    setLoading(true);
    try {
      const res = canAuthor
        ? await questionApi.listLibrary({ limit: 100 })
        : await questionApi.listPractice({ limit: 100 });
      setQuestions(res.data?.questions || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load questions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQuestions();
  }, [canAuthor]);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await questionApi.create({
        title,
        prompt,
        topic,
        difficulty: newDifficulty,
        type,
        isPublished: true,
        isRepositoryQuestion: true,
        testCases: type === 'CODING' ? [{ input: testInput, expectedOutput: testOutput }] : [],
      });
      toast.success('Question added to bank!');
      setShowCreate(false);
      setTitle('');
      setPrompt('');
      fetchQuestions();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to create question');
    }
  };

  const filtered = questions.filter((q) => {
    const matchesDiff = difficulty === 'ALL' || q.difficulty === difficulty;
    const term = search.trim().toLowerCase();
    const matchesTerm = !term || `${q.title} ${q.topic} ${q.prompt}`.toLowerCase().includes(term);
    return matchesDiff && matchesTerm;
  });

  return (
    <div className="sc-page">
      <div className="sc-header">
        <div>
          <h1 className="sc-title">Question Bank &amp; Coding Practice</h1>
          <p className="sc-subtitle">Practice curated coding problems with Judge0 execution and Gemini hints.</p>
        </div>
        {canAuthor && (
          <div className="sc-row">
            <button className="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
              <Plus size={15} /> {showCreate ? 'Close Form' : 'Add Question'}
            </button>
          </div>
        )}
      </div>

      {showCreate && canAuthor && (
        <div className="glass-card" style={{ marginBottom: '1.5rem' }}>
          <h3 style={{ marginBottom: '1rem' }}>Create Question</h3>
          <form onSubmit={handleCreate}>
            <div className="sc-grid-3" style={{ gap: '0.85rem' }}>
              <div className="form-group">
                <label>Title</label>
                <input className="input-field" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </div>
              <div className="form-group">
                <label>Topic</label>
                <input className="input-field" value={topic} onChange={(e) => setTopic(e.target.value)} required />
              </div>
              <div className="form-group">
                <label>Difficulty &amp; Type</label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <select className="sc-select" value={newDifficulty} onChange={(e) => setNewDifficulty(e.target.value)}>
                    <option value="EASY">EASY</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HARD">HARD</option>
                  </select>
                  <select className="sc-select" value={type} onChange={(e) => setType(e.target.value)}>
                    <option value="CODING">CODING</option>
                    <option value="TEXT">TEXT</option>
                    <option value="SYSTEM_DESIGN">SYSTEM_DESIGN</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="form-group">
              <label>Prompt / Problem Statement</label>
              <textarea className="sc-textarea" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} required />
            </div>
            {type === 'CODING' && (
              <div className="sc-grid-2" style={{ gap: '0.85rem' }}>
                <div className="form-group">
                  <label>Sample Test Input</label>
                  <textarea className="sc-textarea" rows={2} value={testInput} onChange={(e) => setTestInput(e.target.value)} />
                </div>
                <div className="form-group">
                  <label>Expected Output</label>
                  <textarea className="sc-textarea" rows={2} value={testOutput} onChange={(e) => setTestOutput(e.target.value)} />
                </div>
              </div>
            )}
            <button type="submit" className="btn btn-primary">Save to Question Bank</button>
          </form>
        </div>
      )}

      <div className="glass-card">
        <div className="sc-between" style={{ marginBottom: '1.25rem' }}>
          <div className="proctor-search" style={{ flex: 1, maxWidth: '360px' }}>
            <Search size={15} className="proctor-search__icon" />
            <input
              className="proctor-search__input"
              placeholder="Search title, topic..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="filter-pills">
            {['ALL', 'EASY', 'MEDIUM', 'HARD'].map((d) => (
              <button
                key={d}
                type="button"
                className={`filter-pill ${difficulty === d ? 'active--all' : ''}`}
                onClick={() => setDifficulty(d)}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading question bank...</div>
        ) : filtered.length === 0 ? (
          <div className="sc-empty">No matching questions found.</div>
        ) : (
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Topic</th>
                  <th>Type</th>
                  <th>Difficulty</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((q) => (
                  <tr key={q._id}>
                    <td style={{ fontWeight: 600 }}>{q.title || q.prompt?.slice(0, 60)}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{q.topic || 'General'}</td>
                    <td><span className="sc-chip">{q.type}</span></td>
                    <td>
                      <span className={`badge ${q.difficulty === 'EASY' ? 'badge-live' : q.difficulty === 'MEDIUM' ? 'badge-upcoming' : 'badge-danger'}`}>
                        {q.difficulty}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: '8px' }}>
                        <button className="btn btn-primary sc-btn-sm" onClick={() => navigate(`/practice/solve/${q._id}`)}>
                          <Play size={13} /> Solve
                        </button>
                        {canAuthor && (
                          <button
                            className="btn btn-danger sc-btn-sm"
                            onClick={async () => {
                              await questionApi.remove(q._id);
                              toast.success('Deleted');
                              fetchQuestions();
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
