import { ChevronRight, Link } from "lucide-react";
import type { StravaActivity } from "../../types/domain";
import { formatDateTime, formatPace } from "../../lib/formatters";

// The activities endpoint returns at most this many recent recordings and doesn't say whether more exist,
// so a full list is described as "most recent" rather than claiming older ones are hidden.
const ACTIVITY_LIST_LIMIT = 100;

export function ActivitiesView({
  activities,
  isStravaConnected = false,
  onOpenStravaSettings,
  onOpenActivity
}: {
  activities: StravaActivity[];
  isStravaConnected?: boolean;
  onOpenStravaSettings: () => void;
  onOpenActivity: (activity: StravaActivity) => void;
}) {
  return (
    <section className="activities-view">
      <header>
        <div>
          <p className="eyebrow">Imported activities</p>
          <h2>
            {activities.length >= ACTIVITY_LIST_LIMIT
              ? `${ACTIVITY_LIST_LIMIT} most recent activities`
              : `${activities.length} ${activities.length === 1 ? "activity" : "activities"}`}
          </h2>
        </div>
      </header>
      {activities.length === 0 ? (
        <div className="activities-empty-state">
          <Link size={22} aria-hidden="true" />
          <div>
            <strong>{isStravaConnected ? "No activities imported yet" : "No activities yet"}</strong>
            <span>
              {isStravaConnected
                ? "Strava is connected. Import your history from Settings, or wait for your next run to sync."
                : "Connect Strava to import your runs and see them here."}
            </span>
          </div>
          <button className="primary-button" type="button" onClick={onOpenStravaSettings}>
            {isStravaConnected ? "Import history" : "Connect Strava"}
          </button>
        </div>
      ) : (
      <div className="activity-table">
        <div className="activity-table-head" aria-hidden="true">
          <span>Activity</span>
          <span>Date</span>
          <span className="activity-col-num">Miles</span>
          <span className="activity-col-num">Pace</span>
          <span className="activity-col-num">Avg HR</span>
          <span />
        </div>
        {activities.map((activity) => (
          <article className="activity-table-row" key={activity.id}>
            <div className="activity-name">
              <strong>{activity.name}</strong>
              <span>{activity.sportType}</span>
            </div>
            <span className="activity-date">{formatDateTime(activity.startDateLocal)}</span>
            <span className="activity-col-num">
              {activity.distanceMiles.toFixed(1)}<span className="activity-mobile-unit"> mi</span>
            </span>
            <span className="activity-col-num">{formatPace(activity.movingTime, activity.distanceMiles)}</span>
            <span className="activity-col-num">
              {activity.averageHeartrate ? <>{Math.round(activity.averageHeartrate)}<span className="activity-mobile-unit"> bpm</span></> : "–"}
            </span>
            <button
              type="button"
              className="activity-open-week"
              title={`Show ${activity.name} in its week`}
              aria-label={`Show ${activity.name} in its week`}
              onClick={() => onOpenActivity(activity)}
            >
              <ChevronRight size={18} />
            </button>
          </article>
        ))}
      </div>
      )}
    </section>
  );
}
