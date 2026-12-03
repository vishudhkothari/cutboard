import { C, F, btn } from './lib/theme'
import { STEP_KCAL_PER_1000 } from './lib/planEngine'

const formatDate = date => date
  ? new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' })
  : '—'
const kcal = value => `${Math.round(value)} kcal`
const LIMITS = {
  maintenance_fraction: '25% of estimated maintenance',
  weight_rate: '0.75% of body weight per week',
  food_floor: 'Minimum food allowance',
}

export default function TargetDetails({ plan, energy, onUseAutomatic }) {
  const quality = energy.calibration
  const note = quality.status === 'transition_hold'
    ? `Holding the ${energy.isDataDriven ? 'learned' : 'formula'} estimate while maintenance water weight settles.`
    : quality.status === 'learning'
      ? `Initial learning: the first calorie review runs on the ${quality.learningGoal}th logged date. ${quality.daysRemaining} more logged ${quality.daysRemaining === 1 ? 'day is' : 'days are'} needed. A projected date assumes daily logging; a review can hold calories unchanged.`
      : quality.status === 'needs_data'
        ? `${quality.reason} ${energy.isDataDriven ? 'Holding the last learned estimate.' : 'Using the formula estimate for now.'}`
        : quality.status === 'waiting_review'
          ? `The current data window is usable. Holding the estimate until the scheduled calibration review on ${formatDate(quality.nextReviewDate)}.`
          : 'Estimated maintenance learns from food, steps and morning weights. Each accepted weekly correction is limited to 100 kcal; a review can leave the target unchanged.'
  const row = (label, value) => <div key={label} style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:14,padding:'7px 0',borderBottom:`1px solid ${C.borderSoft}`}}>
    <dt style={{color:C.textSub}}>{label}</dt>
    <dd style={{margin:0,fontFamily:F.mono,textAlign:'right'}}>{value}</dd>
  </div>

  return <details style={{marginTop:18,paddingTop:14,borderTop:`1px solid ${C.borderSoft}`,fontSize:14,lineHeight:1.55}}>
    <summary style={{cursor:'pointer',color:C.textSub}}>
      <span>{plan.historical ? 'Saved target details' : 'Target details'}</span>
      {!plan.historical && <span style={{float:'right',fontSize:12,color:energy.isManual||energy.atDeficitLimit?C.orange:C.textSub}}>
        {energy.isManual ? 'Fixed target' : quality.status === 'needs_data' ? 'Needs data' : energy.atDeficitLimit ? 'At plan limit' : energy.isDataDriven ? 'Calibrated estimate' : 'Learning'}
      </span>}
    </summary>
    {plan.historical ? <>
      <dl style={{margin:'12px 0'}}>
        {row('Saved allowance', kcal(plan.eatTarget))}
        {row('Saved estimated expenditure', kcal(plan.maintenance))}
        {row('Saved planned deficit', kcal(plan.deficit))}
      </dl>
      <p style={{color:C.textSub,marginBottom:0}}>This day uses its saved target. Current review dates and limits do not replace historical allowances.</p>
    </> : <>
      <dl style={{margin:'12px 0'}}>
        {row('Estimated baseline maintenance', kcal(energy.base))}
        {row('Baseline food target', kcal(energy.target))}
        {row('Usual steps', energy.profile.stepGoal.toLocaleString())}
        {row('Activity reference steps', energy.profile.activityReferenceSteps.toLocaleString())}
        {energy.isManual && row('Fixed calorie override', kcal(energy.profile.manualCalTarget))}
        {row('Steps vs usual', `${energy.stepCredit > 0 ? '+' : ''}${kcal(energy.stepCredit)}`)}
        {row(energy.base >= energy.target ? 'Current baseline deficit' : 'Current baseline surplus', kcal(Math.abs(energy.base-energy.target)))}
        {energy.phase === 'cut' && <>
          {row('Deadline deficit at plan review', energy.deadlineMissed ? 'Deadline passed' : `${kcal(energy.requestedDeficit)}/day`)}
          {row('Maximum automatic deficit', `${kcal(energy.maxDeficit)}/day`)}
        </>}
        {row(plan.deficit >= 0 ? "Today's planned deficit" : "Today's planned surplus", kcal(Math.abs(plan.deficit)))}
      </dl>
      {energy.phase === 'cut' && <p style={{color:C.textSub}}>
        Automatic limit: {LIMITS[energy.deficitLimit]}{energy.deficitLimit === 'food_floor' ? ` (${kcal(energy.floor)}/day)` : ''}.
        {energy.atDeficitLimit && ' The baseline plan already uses the maximum permitted deficit under this estimate.'}
        {energy.isManual && ' This limit describes automatic planning; your fixed baseline food target stays unchanged until cleared.'}
      </p>}
      {energy.isManual && onUseAutomatic && <button style={btn(false,true)} onClick={onUseAutomatic}>Use adaptive target</button>}
      {energy.foodReview && <div style={{color:C.textSub,marginTop:12}}>
        <strong>Food review · {formatDate(energy.foodReview.date)}</strong>
        <div>{energy.foodReview.reason}</div>
        {energy.foodReview.previousTarget !== energy.foodReview.suggestedTarget && <div>{energy.isManual ? 'Suggested baseline' : 'Baseline'}: {energy.foodReview.previousTarget} to {energy.foodReview.suggestedTarget} kcal/day.</div>}
      </div>}
      {energy.manualExceedsLimit && <p style={{color:C.orange}}>The fixed food target exceeds the automatic deficit limit. Review the manual baseline.</p>}
      <p style={{color:C.textSub}}>{note}</p>
      <dl style={{margin:'12px 0'}}>
        {row('Next plan review', formatDate(quality.nextPlanReviewDate))}
        {row(quality.status === 'learning' ? 'First calorie review if logging daily' : 'Next calorie calibration review', quality.nextReviewDate ? formatDate(quality.nextReviewDate) : 'Rechecks with new logs')}
        {quality.firstReviewDue && row('First calorie review due', formatDate(quality.firstReviewDue))}
        {quality.lastAcceptedReview && row('Last accepted calibration review', formatDate(quality.lastAcceptedReview))}
        {energy.foodReview?.lastChange && row('Last food target change', formatDate(energy.foodReview.lastChange))}
      </dl>
      <p style={{color:C.textSub}}>Baseline food holds between weekly plan reviews. Calibration depends on usable records and can leave the target unchanged.</p>
      <div style={{color:C.textSub,fontSize:13}}>
        <div>Logged this cut: {quality.loggedDays} days · Food: {quality.foodDays} · Steps: {quality.stepDays} · Weigh-ins: {quality.weighIns}</div>
        {quality.status === 'learning' && <div>Learning progress: {quality.learningGoal-quality.daysRemaining} of {quality.learningGoal} logged days{quality.learningStart > energy.profile.startDate ? ` since ${formatDate(quality.learningStart)}` : ''}.</div>}
        <div>Each date counts once from {formatDate(energy.profile.startDate)}, including today. Calibration uses food and steps between morning weights, excluding intake on the final morning’s date.</div>
        {energy.estimate && <p>Last accepted observation: {kcal(energy.estimate.tdee)} maintenance, {kcal(energy.estimate.avgIntake)} average intake, window ending {formatDate(energy.estimate.lastDate)}.</p>}
        {(quality.missingFoodDates?.length > 0 || quality.missingStepsDates?.length > 0) && <p>Excluded intervals. {quality.missingFoodDates?.length > 0 && <>Missing food on {quality.missingFoodDates.join(', ')}. </>}{quality.missingStepsDates?.length > 0 && <>Missing steps on {quality.missingStepsDates.join(', ')}.</>}</p>}
      </div>
      {energy.deadlineMissed && <p style={{color:C.orange}}>The deadline passed, but the goal is not confirmed. The cut continues within its limits; review the timeline.</p>}
      {!energy.deadlineMissed && energy.goalTooAggressive && <p style={{color:C.orange}}>The selected timeline exceeds the automatic planning limit. A longer cut may be needed.</p>}
      {energy.phase === 'cut' && plan.eatTarget <= energy.floor && <p style={{color:C.orange}}>The intake floor limits this plan. Food will not be reduced further to force the deadline.</p>}
      {energy.phase === 'cut' && plan.deficit <= 0 && <p style={{color:C.orange}}>This allowance does not create a planned deficit. Review the fixed override or profile.</p>}
      <p style={{color:C.textSub,fontSize:13,marginBottom:0}}>Steps change food and estimated expenditure equally at {STEP_KCAL_PER_1000} kcal per 1,000 above usual. Food, activity and completion dates are estimates.</p>
    </>}
  </details>
}
