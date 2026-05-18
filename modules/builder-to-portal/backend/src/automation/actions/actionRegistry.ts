import type { ActionExecutor } from "../shared/types.js";
import { checkAction } from "./check.action.js";
import { clickAction } from "./click.action.js";
import { closePopupAction } from "./closePopup.action.js";
import { conditionAction } from "./condition.action.js";
import { downloadAction } from "./download.action.js";
import { endAction } from "./end.action.js";
import { extractTableAction } from "./extractTable.action.js";
import { extractTextAction } from "./extractText.action.js";
import { fillAction } from "./fill.action.js";
import { openUrlAction } from "./openUrl.action.js";
import { pauseManualAction } from "./pauseManual.action.js";
import { screenshotAction } from "./screenshot.action.js";
import { selectAction } from "./select.action.js";
import { switchFrameAction } from "./switchFrame.action.js";
import { switchPageAction } from "./switchPage.action.js";
import { uncheckAction } from "./uncheck.action.js";
import { waitFixedAction } from "./waitFixed.action.js";
import { waitForSelectorAction } from "./waitForSelector.action.js";
import { waitForTextAction } from "./waitForText.action.js";
import { waitForUrlAction } from "./waitForUrl.action.js";

export const actionRegistry: Record<string, ActionExecutor> = {
  open_url: openUrlAction,
  click: clickAction,
  fill: fillAction,
  select: selectAction,
  check: checkAction,
  uncheck: uncheckAction,
  wait_for_selector: waitForSelectorAction,
  wait_for_text: waitForTextAction,
  wait_for_url: waitForUrlAction,
  wait_fixed: waitFixedAction,
  pause_manual: pauseManualAction,
  extract_text: extractTextAction,
  extract_table: extractTableAction,
  download_file: downloadAction,
  screenshot: screenshotAction,
  switch_frame: switchFrameAction,
  switch_page: switchPageAction,
  close_popup: closePopupAction,
  condition: conditionAction,
  end: endAction,
};

