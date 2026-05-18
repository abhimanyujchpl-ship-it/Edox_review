import { Paperclip } from "lucide-react";

export default function TrackerAttachmentIcon({
  hasAttachment = false,
  onClick,
  title = "Attachment"
}) {
  const tooltip = hasAttachment ? title : "No Attachment Available";

  return (
    <button
      type="button"
      className={`icon-btn ${hasAttachment ? "attachment-active" : "attachment-inactive"}`}
      title={tooltip}
      onClick={hasAttachment ? onClick : undefined}
      disabled={!hasAttachment}
      aria-label={tooltip}
    >
      <Paperclip size={14} />
    </button>
  );
}
