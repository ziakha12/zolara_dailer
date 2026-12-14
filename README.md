# Telnyx Dialer (Next.js + Tailwind + MongoDB)

## 1. Requirements
- Node.js 22+
- MongoDB 7 or 8 (your own server or MongoDB Atlas)
- A public HTTPS address (a domain, or ngrok for testing). Browsers only allow the microphone on HTTPS or localhost.
- A Telnyx account with credit and at least one purchased number

## 2. Telnyx portal setup
Use this webhook URL everywhere, with webhook API **V2**:
`https://YOUR-DOMAIN/api/webhooks/telnyx`

Menu names in the portal can change over time.

1. **API key**: open https://portal.telnyx.com/#/app/api-keys and click *Create API Key* -> `TELNYX_API_KEY`
2. **Public key**: account settings (left menu) -> *Keys & Credentials* -> *Public Key* -> `TELNYX_PUBLIC_KEY`
3. **Outbound Voice Profile**: create one and add every country you will call to its allowed destinations.
4. **SIP Connection** (*Voice -> SIP Connections -> Add SIP Connection*, credentials-based authentication):
   - Turn **Park Outbound Calls** ON. Required: without it calls bypass the server, so number checks and recording do not work.
   - Set the webhook URL (V2).
   - *Inbound* tab: enable **Receive SIP URI Calls**, limited to your own connections ("internal"). Do not open it to everyone.
   - *Outbound* tab: select your Outbound Voice Profile.
   - Copy the connection ID -> `TELNYX_CREDENTIAL_CONNECTION_ID`
5. **Voice API application** (*Voice -> Programmable Voice -> Call Control / TeXML -> Create Voice App*):
   - Set the webhook URL, choose V2.
   - Outbound settings: select the same Outbound Voice Profile.
   - Copy the application ID -> `TELNYX_VOICE_APP_ID`
6. **Messaging profile** (*Programmable Messaging -> Add New Profile*):
   - Inbound settings: set the webhook URL.
   - Outbound settings: *Manage Allowed Destinations*, select the countries you will text.
   - Copy the profile's unique ID -> `TELNYX_MESSAGING_PROFILE_ID`
   - Texting US recipients from a US number also requires 10DLC registration (or toll-free verification).

You do **not** need to create telephony credentials or point numbers at anything yourself.
The app creates a credential for each new agent, and assigning a number in the app connects it to
the Voice API application and the Messaging Profile.

The app never overrides these webhook URLs; Telnyx uses what you set in the portal.

## 3. Run it
```bash
cp .env.example .env      # fill in the values (skip if you already have a .env)
npm install
npm run db:setup          # required: creates indexes and the first admin
npm run build && npm start   # http://localhost:3000
```
For testing on your own computer, run `ngrok http 3000` in a second terminal, put the https URL in
`APP_URL` and in all three Telnyx webhook settings, then restart the app. Log in through that same https URL.

## 4. Using the app
1. Log in as admin -> **Numbers** -> *Sync numbers from Telnyx*
2. **Agents** -> create an agent
3. **Numbers** -> assign each number to an agent.
   Note: this moves the number's voice and messaging settings to this dialer. Unassigning does not
   restore the old Telnyx settings; incoming calls to that number are rejected.
4. The agent logs in -> *Go online* -> calls and messages. Each agent should be online in one tab only.

## 5. Access
| | Admin | Agent |
|---|---|---|
| Stats, recordings, call/message/activity logs | yes | no |
| Manage agents and numbers | yes | no |
| Dialpad, own messages, own last 15 calls | no | yes |

## 6. Data
Everything is stored in MongoDB (`MONGODB_DB`, default `dialer`):
`users`, `numbers`, `calls`, `recordings` (details), `audio.files` + `audio.chunks` (MP3 files, GridFS),
`messages`, `activity`, `webhookEvents` (raw Telnyx data). Back up with `mongodump` or Atlas backups.
- Recordings make the database grow quickly. Plan disk space and backups.
- MMS: sending is not supported. For incoming MMS only the link is stored, not the file.
- If a recording fails to save, use *Retry save* on the Recordings page.
- Recording laws differ by location; many require telling the other party or getting consent.
  The app does not play any announcement.
- Do not use this dialer for emergency calls.

## 7. Hosting
A VPS (PM2, or Docker with Nginx/Caddy) is recommended. On serverless hosting, large recording
downloads may hit time limits.

## 8. First live test checklist
- [ ] Outbound: the call connects, audio works both ways, cancel / busy / no answer show correctly
- [ ] Inbound: rings when the agent is online, shows "missed" when offline
- [ ] Recordings for both directions show "saved" and play
- [ ] Durations match the Telnyx portal reports
- [ ] SMS sends and receives

### Troubleshooting
Log in as admin and open **Telnyx Check**. It reads your SIP Connection, Voice App and number settings
from Telnyx, and shows the last calls, recordings and webhooks. It does not change anything.
Fix every red item first. Also check the webhook delivery logs in the Telnyx portal.

How an incoming call works: the agent's browser rings while the caller keeps hearing ringing. The caller
is answered only after the agent presses **Accept**; then both sides are connected and recording starts.
If the agent declines or does not answer, the call is logged as missed with the reason.

For incoming call alerts, the agent must press *Go online*, allow notifications, and keep the tab open.

## Notifications and staying online
- Agents go online automatically when they open the dialer and stay online until they log out.
  Switching tabs does not change this. If the connection drops, the page reconnects by itself.
- For call and message alerts outside the dialer tab (another tab, another app, even a closed browser),
  create keys once with `npx web-push generate-vapid-keys`, put them in `.env` as
  `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, and restart. Each agent presses **Enable notifications**
  once in each browser. This needs HTTPS.

## 9. Dialpad
- Round touch keys with a tone on each press (and vibration on devices that support it)
- Hold `0` on an empty number to type `+`
- Delete: tap to remove one digit, hold to clear
- You can paste a number or use a physical keyboard
- During a call, open *Keypad* to send IVR digits (DTMF)

---

# Ring-all version (this project)

Differences from the first dialer:

- **Incoming call on ANY number in your Telnyx account rings ALL online agents.** Whoever accepts first gets the call; everybody else's phone stops ringing.
- **An agent who is already on a call is skipped** (an answered call or an outbound call still in progress). If nobody is free, the caller is rejected and the call is logged as missed (`no_agent_available`).
- If everybody declines or does not answer within 30 s, the call is logged as missed. Every agent who was rung can see it in their Recent Calls and gets a "Missed call" notification.
- Numbers do not need an assigned agent to ring. The assigned agent is only the caller ID for outgoing calls and the receiver of that number's SMS (SMS to an unassigned number is visible to the admin only).
- Agent area: **My stats** (own calls, answer rate, talk time, charts, filters), **Profile** (name-based initials avatar, assigned numbers, change name / email / password).

## Setup
1. Use a **new database name** (`MONGODB_DB=dialer_ringall`) so it does not mix with the first dialer, then `npm install`, `npm run db:setup`, `npm run build`, `npm start`.
2. Use its own Telnyx SIP Connection + Voice API application (or a different set of numbers); one number can only point to one Voice App.
3. Admin > Numbers: press **1. Sync numbers from Telnyx**, then **2. Connect all numbers to this dialer** (points every number to the Voice App and Messaging Profile).
