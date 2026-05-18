export function addDays(date, days) {
  const output = new Date(date);
  output.setDate(output.getDate() + Number(days || 0));
  return output;
}

export function differenceInCalendarDays(dateLeft, dateRight) {
  const left = new Date(dateLeft.getFullYear(), dateLeft.getMonth(), dateLeft.getDate()).getTime();
  const right = new Date(dateRight.getFullYear(), dateRight.getMonth(), dateRight.getDate()).getTime();
  return Math.round((left - right) / (24 * 60 * 60 * 1000));
}
