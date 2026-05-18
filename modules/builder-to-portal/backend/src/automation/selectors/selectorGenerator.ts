import { parse } from "node-html-parser";

import { AppError } from "../../modules/builder-to-portal/utils/appError.js";
import { ERROR_CODES } from "../../modules/builder-to-portal/constants/errorCodes.js";

type SelectorCandidate = {
  selector: string;
  selector_type: "css" | "xpath" | "text" | "role";
  reason: string;
};

export type SelectorGenerationResult = {
  generated_selector: string;
  selector_type: "css" | "xpath" | "text" | "role";
  detected_attributes: Record<string, string | null>;
  selector_candidates: SelectorCandidate[];
};

function cssAttr(name: string, value: string): string {
  const escaped = value.replace(/"/g, '\\"');
  return `[${name}="${escaped}"]`;
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function generateSelectorFromHtml(outerHtml: string): SelectorGenerationResult {
  const root = parse(outerHtml);
  const element = root.firstElementChild ?? root;
  if (!element || !("tagName" in element)) {
    throw new AppError("Unable to parse selected element HTML.", {
      statusCode: 400,
      errorCode: ERROR_CODES.VALIDATION_ERROR,
    });
  }

  const tag = element.tagName?.toLowerCase() || null;
  const id = element.getAttribute("id");
  const dataTestId = element.getAttribute("data-testid");
  const name = element.getAttribute("name");
  const ariaLabel = element.getAttribute("aria-label");
  const placeholder = element.getAttribute("placeholder");
  const role = element.getAttribute("role");
  const className = element.getAttribute("class");
  const inputType = element.getAttribute("type");
  const text = normalizeText(element.text || "");

  const detected_attributes: Record<string, string | null> = {
    tag,
    id: id || null,
    name: name || null,
    className: className || null,
    text: text || null,
    placeholder: placeholder || null,
    ariaLabel: ariaLabel || null,
    role: role || null,
    inputType: inputType || null,
    dataTestId: dataTestId || null,
  };

  const candidates: SelectorCandidate[] = [];

  if (id) {
    candidates.push({ selector: `#${id}`, selector_type: "css", reason: "id" });
  }
  if (dataTestId) {
    candidates.push({
      selector: cssAttr("data-testid", dataTestId),
      selector_type: "css",
      reason: "data-testid",
    });
  }
  if (name) {
    candidates.push({ selector: cssAttr("name", name), selector_type: "css", reason: "name" });
  }
  if (ariaLabel) {
    candidates.push({
      selector: cssAttr("aria-label", ariaLabel),
      selector_type: "css",
      reason: "aria-label",
    });
  }
  if (placeholder) {
    candidates.push({
      selector: cssAttr("placeholder", placeholder),
      selector_type: "css",
      reason: "placeholder",
    });
  }
  if (role && text) {
    candidates.push({
      selector: `${tag || "*"}${cssAttr("role", role)}`,
      selector_type: "role",
      reason: "role + text",
    });
  }
  if (text) {
    candidates.push({
      selector: `text=${text}`,
      selector_type: "text",
      reason: "visible text",
    });
  }
  if (className) {
    const classPart = className
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((item) => `.${item}`)
      .join("");
    if (classPart) {
      candidates.push({
        selector: `${tag || ""}${classPart}`,
        selector_type: "css",
        reason: "class fallback",
      });
    }
  }

  if (tag) {
    candidates.push({
      selector: `//${tag}`,
      selector_type: "xpath",
      reason: "xpath fallback",
    });
  }

  if (candidates.length === 0) {
    throw new AppError("Unable to generate selector candidates.", {
      statusCode: 400,
      errorCode: ERROR_CODES.SELECTOR_NOT_FOUND,
    });
  }

  return {
    generated_selector: candidates[0].selector,
    selector_type: candidates[0].selector_type,
    detected_attributes,
    selector_candidates: candidates,
  };
}

