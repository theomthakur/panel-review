export default function LoadingState({ label }: { label: string }) {
  return (
    <div className="loading-state" role="status">
      <img src="/panel-review-mark.svg" alt="" width="29" height="34" />
      <span>{label}</span>
    </div>
  );
}
