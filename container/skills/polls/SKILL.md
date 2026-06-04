---
name: polls
description: Create WhatsApp polls and understand poll results. Use when the group needs to vote on something, make a decision, or gather preferences.
---

# Polls

Create polls using the `mcp__nanoclaw__send_poll` tool.

## Creating a poll

```
mcp__nanoclaw__send_poll(
  question: "What should we have for dinner?",
  options: ["Pizza", "Sushi", "Tacos", "Burgers"],
  selectable_count: 1
)
```

### selectable_count
- `1` = single choice (default) — each person picks one
- `0` = unlimited — people can select multiple options
- `N` = pick up to N options

### Limits
- 2-12 options per poll
- Works in groups and DMs

## Reading poll results

Poll creation and vote updates appear as regular messages in the conversation. You'll see:
- `📊 Poll: {question}` when a poll is created
- `📊 Poll vote: {voter} voted for {option}` when someone votes

You can use `query_messages` to search for poll-related messages.
