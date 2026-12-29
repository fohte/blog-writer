type ExportSectionErrorProps = {
  message: string
}

export function ExportSectionError({ message }: ExportSectionErrorProps) {
  return (
    <p aria-live="assertive" className="text-sm text-destructive" role="alert">
      {message}
    </p>
  )
}
