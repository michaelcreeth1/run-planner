import { useQueryClient } from "@tanstack/react-query";
import { Route, Target } from "lucide-react";
import { useEffect, useRef } from "react";
import { useProfileId } from "../../lib/profileContext";
import { queryKeys } from "../../lib/queries";
import type { PlanningSection } from "../../lib/navigation";
import type { GoalEditRequest } from "../goals/GoalListEditor";
import { GoalsView } from "../goals/GoalsView";
import { PlansView } from "../plans/PlansView";

export type RuleEditRequest = GoalEditRequest & {
  destination: "baseline" | "plan";
};

export function PlanningWorkspace({
  dataRevision = 0,
  isActive = true,
  editRequest = null,
  onChangeSection,
  onPlanApplied,
  onSelectPlan,
  onSelectWeek,
  section,
  selectedPlanId,
  writesBlocked
}: {
  dataRevision?: number;
  isActive?: boolean;
  editRequest?: RuleEditRequest | null;
  onChangeSection: (section: PlanningSection) => void;
  onPlanApplied: () => void;
  onSelectPlan: (planId: string | null) => void;
  onSelectWeek: (weekStartDate: string) => void;
  section: PlanningSection;
  selectedPlanId: string | null;
  writesBlocked: boolean;
}) {
  const profileId = useProfileId();
  const queryClient = useQueryClient();
  const seenRevisionRef = useRef(dataRevision);

  // Week saves change plan summaries (next unplanned week, mileage); refresh them when the plan is next shown.
  useEffect(() => {
    if (!isActive || !profileId || seenRevisionRef.current === dataRevision) {
      return;
    }
    seenRevisionRef.current = dataRevision;
    void queryClient.invalidateQueries({ queryKey: queryKeys.plans(profileId) });
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.profile(profileId), "plan"] });
  }, [dataRevision, isActive, profileId, queryClient]);

  return (
    <section className="workspace-view" aria-label="Planning workspace">
      <nav className="workspace-tabs" aria-label="Planning sections">
        <button
          type="button"
          className={section === "overview" ? "active" : ""}
          aria-pressed={section === "overview"}
          onClick={() => onChangeSection("overview")}
        >
          <Route size={16} aria-hidden="true" />
          <span>Training plan</span>
        </button>
        <button
          type="button"
          className={section === "goals" ? "active" : ""}
          aria-pressed={section === "goals"}
          onClick={() => onChangeSection("goals")}
        >
          <Target size={16} aria-hidden="true" />
          <span>Goals &amp; races</span>
        </button>
      </nav>

      <div hidden={section !== "overview"}>
        <PlansView
          editRequest={editRequest?.destination === "plan" ? editRequest : null}
          onSelectPlan={onSelectPlan}
          writesBlocked={writesBlocked}
          onPlanApplied={onPlanApplied}
          onSelectWeek={onSelectWeek}
          requestedPlanId={selectedPlanId}
        />
      </div>
      <div hidden={section !== "goals"}>
        <GoalsView
          dataRevision={dataRevision}
          isActive={isActive && section === "goals"}
          editRequest={editRequest?.destination === "baseline" ? editRequest : null}
          writesBlocked={writesBlocked}
          onSelectWeek={onSelectWeek}
        />
      </div>
    </section>
  );
}
