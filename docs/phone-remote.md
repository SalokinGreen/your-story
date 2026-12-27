# Playing Endless Adventure from the couch

Use the packaged Windows desktop app. The hosted website and Next.js development server do not start a phone server.

## One phone controls EA

1. Open Home on the PC. Connect the phone to the same trusted network. If Windows asks about firewall access, allow private networks only.
2. Scan **Play from your phone**. If the computer has multiple network adapters, choose the one connected to the phone's network.
3. Pick a recent story, open Library, or use the pad to move the circular cursor on the TV. Tap to click. Drag the narrow right strip to scroll the area under the cursor.
4. To fill a field, select it on the TV, type or dictate on the phone and tap **Replace text on TV**. In the story composer, **Send action** submits the phone draft directly. A suggested action submits immediately.
5. The narration controls change EA playback and narration volume. Sound stays on the PC or its connected TV. The remote does not change Windows volume or operate system dialogs.

The QR grants control of the app to the first phone that pairs. Keep it private. The LAN connection uses unencrypted HTTP and WebSocket. Use **Turn off remote** on Home to revoke access and stop the listener. Turning it on again creates a fresh link. Normal in-app navigation keeps the connection. A desktop reload or restart requires a new scan.

## Invite other players

Open a story and tap **Party mode** on the remote. Use the touchpad to open the table. Guests scan the separate table QR. They choose a character, take the spotlight and queue their lines. **Play queued turn** sends the group's actions. **Show invite QR** lets late arrivals join.

**Dictate** focuses the field. Tap the microphone on the phone keyboard and review the result. **Voice clip** opens the phone's recorder or audio picker depending on the browser. Clips up to 3 MB go through the desktop to Mistral. Enable speech-to-text and save a Mistral key on the desktop. For guest clips, enable the paid transcription checkbox in the party lobby each time a table opens. The transcript returns only to the submitting phone for review. The API key stays on the PC.

## Verification with two phones

- Pair phone A on Home. Resume a story, submit a choice, pause narration and adjust volume. Lock and unlock A and check reconnection.
- Open a table and join from B. Check A still moves the cursor and B only sees player controls. Verify B can't submit a clip before the host enables it.
- Dictate or attach a short clip on B. Edit the draft before queuing. Verify A can play the turn. Answer a custom GM question on B.
- Close the table. Verify A still works. Turn off the remote and confirm the old link no longer controls EA.
