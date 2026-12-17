// 404 inside the club panel (a deleted club, event or group): keeps the club's nav around it.

import EmptyState from "@/app/components/emptyState";
import NotFoundLinks from "@/app/components/notFoundLinks";

export default function ClubNotFound() {
  return (
    <EmptyState
      className="not-found-panel"
      icon="signpost-split"
      title="Page Not Found"
      message="This club page doesn't exist. The club, event or group may have been deleted."
      action={<NotFoundLinks variant="panel" />}
    />
  );
}
