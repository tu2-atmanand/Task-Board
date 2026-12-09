/** Round up until the countdown expires; switch from minutes to seconds in the final minute. */
export function statusCountdown(seconds: number) {
 const unit = seconds <= 60 ? 1 : 60;
 const rounded = Math.ceil(Math.max(0, seconds) / unit) * unit;
 return {
  rounded,
  text: unit === 1 ? `${rounded}s` : `${rounded / 60} min`,
  delay: Math.max(1, Math.ceil((seconds > 0 ? (seconds % unit || unit) : 1) * 1000)),
 };
}
