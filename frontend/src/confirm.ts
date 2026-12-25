/**
 * Asks before something that cannot be undone. Used instead of window.confirm, which the webview
 * on iOS and macOS answers with "no" without showing anything.
 */
export function confirm(question: string, action: string): Promise<boolean> {
  const dialog = document.createElement("dialog");
  const text = document.createElement("p");
  const buttons = document.createElement("form");
  const cancel = document.createElement("button");
  const ok = document.createElement("button");
  dialog.className = "sheet confirm";
  dialog.setAttribute("aria-label", question);
  text.textContent = question;
  buttons.method = "dialog";
  cancel.className = "button";
  cancel.textContent = "Cancel";
  ok.className = "button danger";
  ok.value = "ok";
  ok.textContent = action;
  buttons.append(cancel, ok);
  dialog.append(text, buttons);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) =>
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "ok");
    }),
  );
}
