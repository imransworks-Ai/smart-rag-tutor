# Smart RAG Tutor — Security Specification (Prompt 3)

## 1. Data Invariants
1. **Mandatory Auth & Strict Ownership:** Every `users/{uid}` document belongs exclusively to `uid == request.auth.uid`. Every `books/{bookId}` document belongs exclusively to `ownerUid == request.auth.uid`.
2. **Parent Book Verification (Master Gate):** All nested subcollections under `books/{bookId}` (`chunks`, `conversations`, `messages`, `quizzes`, `quizKeys`, `quizResults`, `ingestionJobs`) verify that the actual parent `/books/{bookId}` document exists and has `ownerUid == request.auth.uid`, in addition to `resource.data.ownerUid == request.auth.uid` on list/get/create/update/delete.
3. **Immutability & Terminal Locks:**
   - `ownerUid` and `createdAt` (plus `originalFileName`, `fileHash`, `fileSize` on `books`, and `bookId` on `chunks`) cannot be modified after creation.
   - `books/{bookId}/quizKeys/{quizId}` cannot be updated once created (`allow update: if false`).
   - `books/{bookId}/chunks/{chunkId}`, `messages/{messageId}`, and `quizResults/{attemptId}` are immutable (`allow update: if false`).
   - `books/{bookId}/quizzes/{quizId}` only transitions `ready -> submitted`.
4. **No Raw PDF Binaries & Bounded Payloads:** Every string and list enforces strict `.size()` bounds.

## 2. The "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. Unauthenticated read on `/books/b1`
2. Student B reading Student A's `/users/{uidA}`
3. Student B reading or listing Student A's `/books/{bookA}`
4. Student B reading or listing Student A's `/books/{bookA}/chunks`
5. Student B creating a chunk under Student A's book `/books/{bookA}/chunks/c1` even with `ownerUid: uidB`
6. Student B reading or modifying Student A's `/books/{bookA}/conversations` or `/messages`
7. Student B reading Student A's `/books/{bookA}/quizResults`
8. Student A modifying `ownerUid` on `/books/{bookA}`
9. Student A updating `/books/{bookA}/quizKeys/{quizA}` after initial creation
10. Student A injecting a shadow field (`isAdmin: true`) into `/users/{uidA}` or `/books/{bookA}`
11. Student A forging a non-server timestamp on `createdAt`
12. Student A reverting a `submitted` quiz back to `ready`

## 3. Quiz Answer-Key Encryption & Result Signing (Prompt 8)
1. **No Plaintext Answers in Firestore or Browser Quiz Payloads:** `books/{bookId}/quizzes/{quizId}.publicQuestions` stores only question stems, 4 options, and textbook source references (`sourceChapter`, `sourceHeading`, `pageStart`, `pageEnd`, `sourceChunkIds`).
2. **AES-256-GCM Answer-Key Envelope (`books/{bookId}/quizKeys/{quizId}`):**
   - Server compresses the answer key, explanations, and source citations with gzip and encrypts using `aes-256-gcm` (`12`-byte CSPRNG IV, `16`-byte GCM auth tag).
   - **AAD Binding:** Every envelope authenticates `v{keyVersion}:{ownerUid}:{bookId}:{quizId}` as Additional Authenticated Data, plus verifies payload `ownerUid`, `bookId`, `quizId`, and `keyVersion` on decryption. Cross-user, cross-book, or cross-quiz envelope reuse is rejected.
3. **Key Derivation & Rotation Implications:**
   - Encryption and result-signing keys are derived server-side via **HKDF-SHA-256** with separate domain `info` strings from `QUIZ_ENCRYPTION_SECRET` (or `GEMINI_API_KEY` fallback when a dedicated secret is not provisioned).
   - Envelopes record `keyVersion` (`1..100`). To rotate keys without invalidating previously generated quizzes, retain the prior secret under `QUIZ_ENCRYPTION_SECRET_V1` when rotating `CURRENT_KEY_VERSION` and setting `QUIZ_ENCRYPTION_SECRET_V2` / `QUIZ_ENCRYPTION_SECRET`. Because keys never reach client code, rotation requires only server secret updates.
4. **Authoritative Backend Scoring & HMAC-SHA-256 Result Integrity:**
   - `/api/quiz/submit` decrypts the envelope, grades `submittedAnswers`, and returns an HMAC-SHA-256 `resultSignature` (`v1.<base64url>`) bound to `ownerUid`, `bookId`, `quizId`, `submittedAnswers`, `score`, `percentage`, `correctCount`, and `incorrectCount`.
   - `/api/quiz/verify-result` verifies `resultSignature` with constant-time `timingSafeEqual` AND cross-checks the score against the decrypted `quizKeys` envelope before releasing explanations or authoritative scores to `/quiz_results/code.html`.
