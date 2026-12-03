import LoadingIndicator from "./LoadingIndicator.js";

export default function ViewerLoadingOverlay({ loading, operationKey }) {
  if (!loading?.opening) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <div className="cad-loading-overlay absolute inset-0" />
      {/* The step line comes after a moment: an open quicker than that goes from the empty view to the model, with no
          words flashing by. */}
      <div className="absolute inset-0 flex items-center justify-center px-4 text-popover-foreground transition-opacity delay-300 duration-200 starting:opacity-0 motion-reduce:duration-0">
        <LoadingIndicator progress={loading.progress} operationKey={operationKey} />
      </div>
    </div>
  );
}
