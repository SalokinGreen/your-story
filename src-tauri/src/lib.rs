// The bridge to the player's own `claude` CLI (docs/claude-gm-design.md §4).
// Desktop only: a phone cannot run the CLI (decision 10).
#[cfg(desktop)]
mod claude_cli;
// Sign in with ChatGPT (docs/chatgpt-plan-design.md): the sign-in, the tokens
// and the requests. Desktop only.
#[cfg(desktop)]
mod chatgpt_plan;
// Playing on the player's Antigravity plan (docs/agy-design.md): their installed
// `agy` over its protocol server, with the game's tools. Desktop only.
#[cfg(desktop)]
mod antigravity;
// Party mode's LAN server (docs/party-mode-design.md §4.1). Desktop only: it
// is the table, and phones are the players.
#[cfg(desktop)]
mod party_server;

#[cfg(desktop)]
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let builder = tauri::Builder::default()
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_opener::init());

  // One invoke_handler for every command: a second one would replace the first.
  #[cfg(desktop)]
  let builder = builder
    .manage(claude_cli::CliProcesses::default())
    .manage(chatgpt_plan::ChatGptPlan::default())
    .manage(antigravity::AgyTurns::default())
    .manage(party_server::PartyServer::default())
    // A full page load (a reload, or the webview navigating away) ends the
    // JavaScript that owns an open party table, so the LAN server stops with
    // it: it runs only while party mode is open.
    .on_page_load(|webview, payload| {
      if matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
        let app = webview.app_handle().clone();
        // And any `agy` turn that page was driving.
        if let Some(turns) = app.try_state::<antigravity::AgyTurns>() {
          turns.close_all();
        }
        tauri::async_runtime::spawn(async move {
          if let Some(party) = app.try_state::<party_server::PartyServer>() {
            party.stop().await;
          }
        });
      }
    })
    .invoke_handler(tauri::generate_handler![
      claude_cli::claude_cli_status,
      claude_cli::claude_cli_run,
      claude_cli::claude_cli_cancel,
      chatgpt_plan::chatgpt_status,
      chatgpt_plan::chatgpt_sign_in,
      chatgpt_plan::chatgpt_cancel_sign_in,
      chatgpt_plan::chatgpt_sign_out,
      chatgpt_plan::chatgpt_models,
      chatgpt_plan::chatgpt_request,
      chatgpt_plan::chatgpt_cancel,
      antigravity::agy_status,
      antigravity::agy_models,
      antigravity::agy_turn,
      antigravity::agy_tool_result,
      antigravity::agy_prompt,
      antigravity::agy_close,
      party_server::party_start,
      party_server::party_send,
      party_server::party_kick,
      party_server::party_stop
    ]);

  builder
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
