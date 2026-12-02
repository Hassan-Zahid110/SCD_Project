# ADR-001: Hybrid Search with Reciprocal Rank Fusion for M6 Knowledge Base

- **Title**: Use Hybrid Search (BM25 Lexical + Gemini Embeddings + RRF Reranking) for the Knowledge Base
- **Status**: Accepted
- **Context**: Pure semantic vector search misses exact startup names (e.g., `PGPulse`, `TraceDiff`, `StudyDeck`) and exact technical identifiers (`EXPLAIN ANALYZE`, `trivy`), while pure keyword matching misses paraphrased pain points.
- **Options**: (1) Vector search only, (2) Keyword search only, (3) Hybrid keyword + vector search combined with Reciprocal Rank Fusion (RRF) and recency boost.
- **Decision**: Hybrid search with RRF and card-level deduplication in `server/modules/m6_knowledge_base.ts`.
- **Why**: Passes the 20-query retrieval quality gate (`npm test`) while preserving exact product-name matches and graceful fallback to trigram similarity when embeddings are uncached.
- **Cost**: Slightly higher query logic complexity and optional embedding latency on uncached chunks, mitigated by M2 retrieval TTL caching.
- **AI use**: Architecture drafted with AI assistance and verified directly against the 20-query retrieval benchmark in `tests/verdict_engine.test.ts`.
