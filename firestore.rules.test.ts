// Security Rules Matrix for Smart RAG Tutor (Prompt 3)
// Validates Student A vs Student B isolation across all 9 collections.

export const SECURITY_TEST_CASES = [
  { id: 1, actor: null, op: 'get', path: '/books/bookA', expected: 'PERMISSION_DENIED' },
  { id: 2, actor: 'studentB', op: 'get', path: '/users/studentA', expected: 'PERMISSION_DENIED' },
  { id: 3, actor: 'studentB', op: 'get', path: '/books/bookA', expected: 'PERMISSION_DENIED' },
  { id: 4, actor: 'studentB', op: 'list', path: '/books/bookA/chunks', expected: 'PERMISSION_DENIED' },
  { id: 5, actor: 'studentB', op: 'create', path: '/books/bookA/chunks/c1', expected: 'PERMISSION_DENIED' },
  { id: 6, actor: 'studentB', op: 'list', path: '/books/bookA/conversations/chat1/messages', expected: 'PERMISSION_DENIED' },
  { id: 7, actor: 'studentB', op: 'list', path: '/books/bookA/quizResults', expected: 'PERMISSION_DENIED' },
  { id: 8, actor: 'studentA', op: 'update', path: '/books/bookA', data: { ownerUid: 'studentB' }, expected: 'PERMISSION_DENIED' },
  { id: 9, actor: 'studentA', op: 'update', path: '/books/bookA/quizKeys/quizA', data: { encryptedAnswerKey: 'tampered' }, expected: 'PERMISSION_DENIED' },
  { id: 10, actor: 'studentA', op: 'create', path: '/users/studentA', data: { isAdmin: true }, expected: 'PERMISSION_DENIED' },
  { id: 11, actor: 'studentA', op: 'create', path: '/books/bookA', data: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { id: 12, actor: 'studentA', op: 'update', path: '/books/bookA/quizzes/quizA', data: { status: 'ready' }, expected: 'PERMISSION_DENIED' },
];
