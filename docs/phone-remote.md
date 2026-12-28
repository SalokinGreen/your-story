# Playing Endless Adventure from the couch

Use the packaged Windows desktop app. The hosted website and Next.js development server do not start a phone server.

## One phone controls EA

1. Open Home on the PC. Connect the phone to the same trusted network. If Windows asks about firewall access, allow private networks only.
2. Scan **Play from your phone**. If the computer has multiple network adapters, choose the one connected to the phone's network.
3. The phone has four tabs:
   - **Play** follows the PC. In a story it shows the suggested actions, a text box and the narration buttons. Anywhere else it lists recent stories. A suggested action is sent as soon as you tap it.
   - **Touchpad** moves the circular cursor on the TV. Tap to click, and drag the strip on the right edge to scroll. Select a field on the TV and a text box appears under the pad: type, then **Put on PC**. Select a list and its options appear there instead.
   - **Party** shows who has joined, the invite button and **Play the turn**.
   - **More** has Home, Library, narration volume and the phone's own theme.
4. Sound stays on the PC or its connected TV. The remote does not change Windows volume or operate system dialogs.

The QR grants control of the app to the first phone that pairs. Keep it private. The LAN connection uses unencrypted HTTP and WebSocket. Use **Turn off remote** on Home to revoke access and stop the listener. Turning it on again creates a fresh link. Normal in-app navigation keeps the connection. A desktop reload or restart requires a new scan.

## Invite other players

Every story opens its own party table, so there is nothing to switch on. On the remote's **Party** tab, tap **Show the invite QR on the PC**, or click the phone button beside the story's menu. Guests scan that QR, which is separate from the remote's. They choose a character, take the spotlight and queue their lines, and **Play the turn** sends the group's actions. The PC stays in solo play until the first guest takes a seat. To stop tables opening by themselves, use Settings → Game.

The mic button offers two ways to speak. **Use my keyboard's mic** puts the cursor in the box, for the microphone on the phone's own keyboard. **Record a clip** opens the phone's recorder or audio picker depending on the browser. Clips up to 3 MB go through the desktop to Mistral. Enable speech-to-text and save a Mistral key on the desktop. For guest clips, enable the paid transcription checkbox in the party lobby each time a table opens. The transcript returns only to the submitting phone for review. The API key stays on the PC.

## Verification with two phones

- Pair phone A on Home. Resume a story, submit a choice, pause narration and adjust volume. Lock and unlock A and check reconnection.
- Show the invite and join from B. Check A still moves the cursor and B only sees player controls. Verify B can't submit a clip before the host enables it.
- Speak or record a short clip on B. Edit the draft before queuing. Verify A can play the turn. Answer a custom GM question on B.
- Close the table. Verify A still works. Turn off the remote and confirm the old link no longer controls EA.
