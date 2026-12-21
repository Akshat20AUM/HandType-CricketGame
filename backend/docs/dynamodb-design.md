# DynamoDB Single-Table Design — The HandType Cricket

* **Billing mode:** On-demand (`PAY_PER_REQUEST`)
* **Primary key:** `PK` (String), `SK` (String)
* **GSI1 (Leaderboards):** `GSI1PK` (String), `GSI1SK` (String) — projection: `ALL`
* **TTL attribute:** `ttl` (epoch seconds)

## Item Types

| Entity | PK | SK | GSI1PK | GSI1SK | TTL |
| --- | --- | --- | --- | --- | --- |
| Player profile | `PLAYER#<player_id>` | `PROFILE` | — | — | No |
| Token lookup | `TOKEN#<token_hash>` | `LOOKUP` | — | — | No |
| Match record (latest 10) | `PLAYER#<player_id>` | `MATCH#<epoch_ms>#<match_id>` | — | — | No |
| Match idempotency marker | `PLAYER#<player_id>` | `MATCHID#<match_id>` | — | — | No |
| Lifetime stats | `PLAYER#<player_id>` | `STATS` | — | — | No |
| All-time best score | `PLAYER#<player_id>` | `BEST#<mode>#ALL` | `LB#<mode>#ALL` | `<score:06d>#<inverted_ts:013d>#<player_id>` | No |
| Weekly best score | `PLAYER#<player_id>` | `BEST#<mode>#WEEK#<yyyy-ww>` | `LB#<mode>#WEEK#<yyyy-ww>` | `<score:06d>#<inverted_ts:013d>#<player_id>` | Yes |
| Per-token rate limit | `RL#<token_hash>#<bucket>` | `COUNT` | — | — | Yes |

## Access Patterns

1. **Create / fetch player by token:** `GetItem` on `TOKEN#<token_hash>` → `GetItem` on `PLAYER#<player_id>` / `PROFILE`.
2. **Save match (idempotent, keep latest 10):** Conditional `PutItem` on `MATCHID#<match_id>` (`attribute_not_exists(PK)`), write `MATCH#...`, query `begins_with(SK, "MATCH#")` descending and batch-delete any overflow past 10.
3. **Update best score (monotonic):** Conditional `PutItem` with `attribute_not_exists(score) OR score < :new_score`.
4. **Top 20 leaderboard:** Single `Query` on `GSI1` with `GSI1PK = LB#<mode>#<period>` and `ScanIndexForward=False`, `Limit=20`. Ties break by earlier `achieved_at` (larger inverted timestamp), then `player_id`.
5. **Delete player & all data:** `Query` all items under `PK = PLAYER#<player_id>`, batch-delete them plus `TOKEN#<token_hash>` / `LOOKUP`.
6. **Distributed rate limit:** Conditional `UpdateItem` incrementing `count` only while `count < :max` on `RL#<token_hash>#<bucket>` with `ttl`.