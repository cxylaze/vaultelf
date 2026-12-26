# VaultElf — Box evidence vault agent
Fly.io Hack-mas personal agent on a Sprite. Drop a document: VaultElf
classifies it (receipt/warranty/contract/travel/medical/identity/bounty
evidence), files it into the matching **Box** folder via the Sprites
connector (key stays off the Sprite), remembers it in **Pinecone**, and
refuses to file duplicates twice. Search it semantically later.
MCP server at `POST /mcp`: `vaultelf_file`, `vaultelf_classify`,
`vaultelf_search`. Synthetic/demo data only; secrets redacted before filing.
Run: `npm start` · Test: `npm test`
