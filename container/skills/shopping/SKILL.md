---
name: shopping
description: Search grocery products on Shufersal or Wolt. Reads the grocery list from Microsoft To Do (Shufersal list), searches APIs, presents matches with prices and links.
---

# Shopping Skill

Search grocery products on *Shufersal* or *Wolt*, present matches with prices and clickable links.

## Workflow

1. Read the grocery list: use `mcp__nanoclaw__todo_list` (reads from the "Shufersal" list in Microsoft To Do)
2. If the list is empty, tell the user and stop
3. Ask the user: *Shufersal* or *Wolt*?
4. For each item, search the chosen platform's API (top 3 results per item)
5. Present results in WhatsApp-friendly format (see Output Format below)
6. **Update each To Do item's notes** via `mcp__nanoclaw__todo_update` — set `notes` with the product details. Do NOT change the `title`. Format the notes as:
   ```
   Product name as shown on website
   Price ₪
   Link
   ```
   Example: `notes: "חלב תנובה 3% בקרטון 1 ליטר\n7.28 ₪\nhttps://www.shufersal.co.il/online/he/p/P_4131074"`
   If multiple good matches, include top 2-3 in the notes.
7. Optionally mark purchased items complete via `mcp__nanoclaw__todo_complete` with the task's `task_id`

## Shufersal API

Search endpoint (GET, no auth required):

```
curl -s 'https://www.shufersal.co.il/online/he/search/results?q={url-encoded-query}&limit=3'
```

Response is HTML. Parse the JSON embedded in the page, or use this direct API:

```
curl -s 'https://www.shufersal.co.il/online/he/search/results?q={url-encoded-query}&limit=3&ajax=true'
```

Key fields in the response `results` array:
- `name` — product name (Hebrew)
- `code` — product code (for building link)
- `price.formattedValue` — price string (e.g. "7.28")
- `brand.name` — brand
- `stock.stockLevelStatus.code` — "inStock" or "outOfStock"
- `summary` — short description
- `promotionMsg` — current promotion (if any)

Product link format:
```
https://www.shufersal.co.il/online/he/p/{code}
```

Hebrew queries work natively. URL-encode them with curl's `--data-urlencode` or manually.

## Wolt API

Search endpoint (POST, no auth required):

```
curl -s -X POST 'https://restaurant-api.wolt.com/v1/pages/search' \
  -H 'Content-Type: application/json' \
  -d '{"q":"query","target":"items","lat":LAT,"lon":LON}'
```

Key fields — nested under `sections[0].items[].link.menu_item_details`:
- `name` — product name
- `price` — price in cents (divide by 100 for shekels)
- `venue_name` — store/restaurant name
- `venue_slug` — for building link
- `city_slug` — city segment for the URL
- `id` — item ID for deep-linking
- `unit_price_v2` — unit price info
- `unit_size_v2` — unit size info

Product link format:
```
https://wolt.com/he/isr/{city_slug}/venue/{venue_slug}?item={id}
```

Example: `https://wolt.com/he/isr/hasharon/venue/super-sapir-kadima?item=44d9f56936fdf3eec5f0d6e4`

### Location for Wolt

Wolt requires lat/lon coordinates. Use this priority:

1. **User's shared location** — check recent messages for a `location="lat,lon"` attribute. If found, use those coordinates.
2. **Default: Even Yehuda** — `lat: 32.2696, lon: 34.8876`

To check for a shared location, look at recent messages in the conversation for the `location` attribute.

## Output Format

Use WhatsApp-friendly formatting (no markdown):

```
*חלב (Milk)*
1. חלב בקרטון 3% תנובה — 7.28 ₪
   https://www.shufersal.co.il/online/he/p/P_4131074
2. חלב מועשר 3% יטבתה — 9.20 ₪ (מבצע: 2 ב-15 ₪)
   https://www.shufersal.co.il/online/he/p/P_7290107932080
```

For each item:
- Bold the item name from the grocery list
- Number results 1-3
- Show: product name — price ₪
- If there's a promotion, add it in parentheses
- Include the direct product link on the next line

## Batch Strategy

- Search items sequentially, one curl per item
- For lists with more than 5 items, send progress updates via `mcp__nanoclaw__send_message` (e.g. "Searching 3/10: ביצים...")
- `sleep 1` between requests to avoid rate limiting
- Skip items with no results — note them at the end

## Error Handling

- Empty grocery list → tell the user "The Super list is empty"
- API error or no results for an item → note it and continue with the next item
- Network failure → retry the request once, then report the error and continue

## Important

- Browser-based cart building (login + add-to-cart) is planned for a future phase. Do NOT attempt it.
- Always present results with prices in ₪ (shekels)
- Use Hebrew for product names as returned by the APIs
