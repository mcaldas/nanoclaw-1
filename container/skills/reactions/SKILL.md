---
name: reactions
description: React to WhatsApp messages with emoji. Use when the user asks you to react, when acknowledging a message with a reaction makes sense, or when you want to express a quick response without sending a full message.
---

# Reactions

React to messages with emoji using the `mcp__nanoclaw__add_reaction` tool.

## When to use

- User explicitly asks you to react ("react with a thumbs up", "heart that message")
- Quick acknowledgment is more appropriate than a full text reply
- Expressing agreement, approval, or emotion about a specific message

## How to use

`add_reaction` takes the **numeric message id** (the `#N` shown next to each incoming
message in your context) and the **emoji character** itself:

```
mcp__nanoclaw__add_reaction(messageId: 42, emoji: "👍")
```

- `messageId` — the numeric id of the message you're reacting to (required). It's the
  `#N` shown with each incoming message, not the long WhatsApp id.
- `emoji` — the literal emoji character (`👍`, `❤️`, `🔥`), not a name.

### Remove a reaction

Send an empty string to remove your reaction:

```
mcp__nanoclaw__add_reaction(messageId: 42, emoji: "")
```

## Common emoji

| Emoji | When to use |
|-------|-------------|
| 👍 | Acknowledgment, approval |
| ❤️ | Appreciation, love |
| 😂 | Something funny |
| 🔥 | Impressive, exciting |
| 🎉 | Celebration, congrats |
| 🙏 | Thanks, prayer |
| ✅ | Task done, confirmed |
| ❓ | Needs clarification |
