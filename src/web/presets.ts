import playwright from "../../fixtures/playwright.json?raw";
import junit from "../../fixtures/junit.xml?raw";
import beforeHash from "../../fixtures/checkout.before.html?raw";
import afterHash from "../../fixtures/checkout.after.html?raw";

export interface AuditDraft {
  kind: "css" | "xpath";
  selector: string;
  before: string;
  after: string;
}

export const drift: AuditDraft = {
  kind: "css",
  selector: ".checkout > .btn-primary",
  before: `<div class="checkout">
  <button class="btn-primary">
    Place order
  </button>
</div>`,
  after: `<div class="checkout">
  <div class="actions">
    <button data-testid="place-order" id="submit-order"
            aria-label="Place order" class="btn-submit">
      Place order
    </button>
  </div>
</div>`,
};

export const hash: AuditDraft = {
  kind: "css", selector: ".pay_a71cf", before: beforeHash.trim(), after: afterHash.trim(),
};

export const reports = {
  "playwright-json": { format: "playwright-json", content: playwright.trim() },
  "junit-xml": { format: "junit-xml", content: junit.trim() },
} as const;
