/** A move's consequence, with a second line when it changes where igni runs for the people moved. */
export function MoveConsequence({ text, shift }: { text: string; shift: string }) {
  if (!shift) return <>{text}</>
  return (
    <div className="form-stack">
      <p>{text}</p>
      <p>{shift}</p>
    </div>
  )
}
