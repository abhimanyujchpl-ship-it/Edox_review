import { Pencil, Trash2 } from "lucide-react";
import TrackerAttachmentIcon from "./TrackerAttachmentIcon.jsx";

export default function TrackerRowActions({
  onEdit,
  onDelete,
  onAttachment,
  hasAttachment = false,
  disableDelete = false,
  editTitle = "Edit",
  deleteTitle = "Delete",
  attachmentTitle = "Attachment"
}) {
  return (
    <div className="tracker-row-actions">
      <button type="button" className="icon-btn" title={editTitle} onClick={onEdit}>
        <Pencil size={14} />
      </button>
      {typeof onAttachment === "function" ? (
        <TrackerAttachmentIcon hasAttachment={hasAttachment} onClick={onAttachment} title={attachmentTitle} />
      ) : null}
      <button type="button" className="icon-btn danger-btn" title={deleteTitle} onClick={onDelete} disabled={disableDelete}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}
