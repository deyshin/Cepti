import { isControlPresented, isPasswordField, labelTextFor } from '@/lib/dom';
import { explain, type PrecheckedRules } from '@/rules';
import type { Detector } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 1: pre-checked boxes.
 *
 * Flags a checkbox or toggle that is already on, was not turned on by the
 * user, and whose label mentions an add-on, insurance, a subscription, a
 * newsletter, marketing, or sharing data with partners. The fix unticks it.
 *
 * Only the checked *state* is read. Nothing the user typed is looked at.
 */
export function createPrecheckedDetector(rules: PrecheckedRules, env: DetectorEnv): Detector {
  return {
    id: 'prechecked',
    detect(root) {
      const findings = [];
      for (const control of Array.from(root.querySelectorAll(rules.controlSelector))) {
        if (isSkipped(env, control) || isPasswordField(control)) continue;
        if (!isOn(control) || isDisabled(control)) continue;
        // A box the user ticked is their choice, not a trap.
        if (env.userTouched(control)) continue;

        const label = labelTextFor(control, rules.maxLabelLength);
        if (!label || label.length > rules.maxLabelLength) continue;
        if (!rules.labelKeywords.some((keyword) => keyword.test(label))) continue;
        if (!isControlPresented(control)) continue;

        findings.push(
          makeFinding(env, rules, control, {
            explanation: explain(rules),
            fix: { kind: 'uncheck', label: rules.fix.label },
          }),
        );
      }
      return findings;
    },
  };
}

function isOn(control: Element): boolean {
  if (control.localName === 'input') return (control as HTMLInputElement).checked === true;
  return control.getAttribute('aria-checked') === 'true';
}

function isDisabled(control: Element): boolean {
  return control.matches(':disabled') || control.getAttribute('aria-disabled') === 'true';
}
