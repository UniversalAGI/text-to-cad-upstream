import { Eye, EyeOff } from "lucide-react";
import { Button } from "@cad/ui/primitives/button";
import { TreeRowActions } from "@cad/ui/primitives/tree-row";
import { TooltipHint } from "@cad/ui/primitives/tooltip";
import { useI18n } from "@cad/ui/i18n";

/** A row's Hide/Reveal eye, as a tree row's is (`TreeRowActions`): over the row's right end, on hover, kept while put away. */
export function RowEye({ name, away, onToggle, pressed = undefined }) {
  const { t } = useI18n();
  return <TreeRowActions persistent={away}>
    <TooltipHint content={t(away ? "tree.reveal" : "tree.hide")}>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={t(away ? "tree.revealNamed" : "tree.hideNamed", { name })} aria-pressed={pressed}
        className="h-5 w-4 text-muted-foreground" onClick={(event) => { event.stopPropagation(); onToggle(); }}>
        {away ? <EyeOff className="size-3" aria-hidden="true" /> : <Eye className="size-3" aria-hidden="true" />}
      </Button>
    </TooltipHint>
  </TreeRowActions>;
}
