# 💬 Direct — Instagram DM Inspired 1-on-1 Private Chat

A private, aesthetic 1-on-1 chatting website inspired by Instagram DMs.

---

## 🔐 1. Login System & Person Identities

When opening the website, users are greeted with a passcode screen prompting for a 4-digit PIN.

| User | 4-Digit Passcode | Identity | Handle |
| :--- | :--- | :--- | :--- |
| **Person 1** | `2125` | Alex | `@alex_sky` |
| **Person 2** | `6969` | Jordan | `@jordan_ray` |

* Both enter the **same private room**, with distinct avatars, names, and handles.
* **No public registration** or extra users.
* Users can customize their display name, bio, or avatar presets by clicking their profile in the bottom left.

---

## 📱 2. Chat Interface & Features (Instagram DMs)

* **Instagram-Inspired UI**: Signature OLED dark mode with toggleable light mode, crisp typography, and glassmorphic touches.
* **Chat Bubbles**:
  * **Sent Messages**: Instagram purple-pink-blue gradient (`linear-gradient(135deg, #7F00FF, #E100FF, #0072FF)`), right-aligned.
  * **Received Messages**: Instagram dark grey (`#262626`), left-aligned with partner profile picture.
* **Live Presence Status**: Displays `"Active now"` with an animated green glowing dot, or last seen time.
* **Real-time Messaging**: Powered by WebSockets (Socket.io) with instant delivery.
* **Typing Indicator**: 3-dot pulsing bubble with partner avatar (`... is typing`).
* **Message Timestamps & Grouping**: Grouped by date (`Today`, `Yesterday`) with exact timestamps.
* **Sharing Images**:
  * Attach button with file picker.
  * **Drag-and-drop** directly into the window.
  * **Clipboard paste (Ctrl+V)** from anywhere.
  * Fullscreen lightbox viewer with download option.
* **Send GIFs**: Integrated GIF drawer with trending reactions (Love, Funny, Mood, Reaction).
* **Emoji Picker**: Instagram-style emoji drawer categorized with search.
* **Message Replies**: Quoted reply preview above input; rendered inside bubble.
* **Unsend / Delete**: Unsend messages for both people in real time.
* **Reactions**:
  * Double-click/double-tap to send a popping ❤️ heart animation.
  * Hover reaction bar (`❤️`, `😂`, `😭`, `🔥`, `😮`, `👏`).
  * Docked reaction counter badge on bubbles.
* **Seen Receipts**: Shows `"Seen"` with the partner's mini avatar when viewed.
* **Auto-Scroll**: Smoothly scrolls down to newest message, with a floating `"New messages ↓"` pill if scrolled up.

---

## 🚫 3. Features Excluded

As requested:
* ❌ No voice calls
* ❌ No video calls
* ❌ No complicated stickers
* ❌ No stories or reels
* ❌ No group chats

---

## ⏳ 4. Automatic 7-Day Chat Clearing

* **Background Automated Reset**: An independent server-side timer checks and purges all chat messages and uploaded photos every **7 days**, even if nobody has the website open.
* **Prominent Countdown Notice**:
  * Top banner: `⏳ Messages automatically clear every 7 days. Next reset: 6d 23h 45m`
  * Sidebar reset card with live countdown.
  * Details slide-over drawer with exact date and time.
* **Weekly Continuous Cycle**: Resets and immediately begins the next 7-day countdown automatically.

---

## 🚀 How to Run

1. Open a terminal in this folder:
   ```bash
   node server.js
   ```
   *Or double-click `start.bat`.*

2. Open your browser:
   * **Person 1**: Open [http://localhost:3000](http://localhost:3000) and enter passcode `2125`.
   * **Person 2**: Open [http://localhost:3000](http://localhost:3000) (e.g. in another tab or incognito window) and enter passcode `6969`.

---

## 🔔 5. Automated Offline Notification System (Meta Instagram Messaging API)

Sends at most **one** batched notification DM when the receiving member is offline, enforces a configurable cooldown (default **5 minutes**), and resets automatically once the recipient opens and reads the conversation.

### Required Environment Variables (e.g., on Render)

| Variable | Description |
| :--- | :--- |
| `IG_ACCESS_TOKEN` | Meta Graph API Access Token (`instagram_business_manage_messages` or `instagram_manage_messages`) from an Instagram Business/Creator account |
| `IG_ACCOUNT_ID` | Optional IG Professional Account ID (defaults to `me` for `graph.instagram.com`) |
| `IG_API_MODE` | `instagram` (default, uses `graph.instagram.com`) or `facebook` (uses `graph.facebook.com`) |
| `IG_PERSON1_IGSID` | Optional static IGSID for Member 1 (or auto-link via webhook) |
| `IG_PERSON2_IGSID` | Optional static IGSID for Member 2 (or auto-link via webhook) |
| `META_VERIFY_TOKEN` | Webhook verification token configured in Meta App Dashboard (`/api/study/notify-hook`) |
| `META_APP_SECRET` | Meta App Secret for `X-Hub-Signature-256` webhook HMAC verification |
| `NOTIFY_COOLDOWN_MINUTES` | Cooldown duration in minutes (default: `5`) |
| `NOTIFY_BATCH_DELAY_MS` | Burst grouping window in ms before sending (default: `1500`) |
| `NOTIFY_MESSAGE_TEXT` | Custom notification DM body |

### Webhook & Linking
1. Set Meta Webhook Callback URL to `https://YOUR-DOMAIN/api/study/notify-hook` with `META_VERIFY_TOKEN`.
2. Each member opens **Bank Info → Offline Alert Sync → Generate Sync Code** inside the authenticated workspace and DMs the `QB-...` code to your linked Instagram Professional account to securely bind their IGSID and open their 24-hour Meta messaging window.
