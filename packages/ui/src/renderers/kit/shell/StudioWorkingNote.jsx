// Studio (studio-base): while the host's agent is changing the project (`tab-store/workingHost.ts`), a note in plain
// words, so the engineer knows the part on screen may change under them. It is one of the frame's status rows
// (`ViewFrame.jsx`'s `statusNode`): under the strip, or at the top centre where there is no strip, so it never stands
// under the strip's own box. Nothing in it animates (a continuously repainting animation pegs the GPU on
// high-refresh displays).
import { useI18n } from "@cad/ui/i18n";

export default function StudioWorkingNote() {
  const { t } = useI18n();
  return <div role="status" aria-live="polite" title={t("studio.workingLabel")} data-studio-working=""
    className="pointer-events-none flex min-w-0 items-center gap-1.5 rounded-md bg-background/95 px-1 py-0.5 text-xs text-muted-foreground shadow-sm">
    <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-info" />
    <span className="truncate">{t("studio.working")}</span>
  </div>;
}
