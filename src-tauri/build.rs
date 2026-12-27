fn main() {
  // Naming the app's own commands in a manifest makes each of them need an
  // explicit permission (capabilities/default.json grants them to the main
  // window only). Without a manifest, every window could call every command.
  tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
    tauri_build::AppManifest::new().commands(&[
      "claude_cli_status",
      "claude_cli_run",
      "claude_cli_cancel",
      "chatgpt_status",
      "chatgpt_sign_in",
      "chatgpt_cancel_sign_in",
      "chatgpt_sign_out",
      "chatgpt_models",
      "chatgpt_request",
      "chatgpt_cancel",
      "agy_status",
      "agy_models",
      "agy_turn",
      "agy_tool_result",
      "agy_prompt",
      "agy_close",
      "party_start",
      "party_send",
      "party_kick",
      "party_stop",
    ]),
  ))
  .expect("failed to run tauri-build");
}
