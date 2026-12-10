import { useState } from "react"
import { Navigate } from "react-router-dom"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { AuthShell } from "@/components/auth/AuthShell"
import { PhoneNumberInput } from "@/components/shared/PhoneNumberInput"
import { useAuth } from "@/contexts/AuthContext"
import { useAfterLoginPath, useLogout } from "@/hooks/useAuth"
import { useSavePhoneNumber } from "@/hooks/useAuthFlows"
import { whatsappNumberSchema } from "@/lib/validation"
import { ApiError } from "@/transport/http"

// The stop RequirePhone sends people to until their profile has a WhatsApp number.
export default function AddPhonePage() {
  const { realUser, permissions } = useAuth()
  const afterLoginPath = useAfterLoginPath()
  const logout = useLogout()
  const save = useSavePhoneNumber()
  const [phone, setPhone] = useState("")
  const [error, setError] = useState<string | null>(null)

  // Already has one (or got here by typing the address): carry on.
  if (realUser?.phoneNumber) return <Navigate to={afterLoginPath(permissions)} replace />

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = whatsappNumberSchema.safeParse(phone)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter a valid WhatsApp number")
      return
    }
    setError(null)
    save.mutate(parsed.data, {
      onError: (err) => toast.error(err instanceof ApiError ? err.message : "Could not save your number"),
    })
  }

  return (
    <AuthShell
      title="Add your WhatsApp number"
      description="Your team uses it to reach you about the bugs, feature requests and tickets you're involved in."
    >
      <form className="grid gap-4" onSubmit={onSubmit} noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="phoneNumber">WhatsApp number</Label>
          <PhoneNumberInput
            id="phoneNumber"
            value={phone}
            onChange={(v) => {
              setPhone(v)
              if (error) setError(null)
            }}
          />
          {error ? (
            <p className="text-xs text-destructive" data-cy="add-phone-error">{error}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Pick your country code, then type the number without it. You can change it later in Settings.
            </p>
          )}
        </div>
        <Button type="submit" className="w-full" disabled={save.isPending} data-cy="add-phone-submit">
          {save.isPending ? "Saving…" : "Save and continue"}
        </Button>
      </form>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        Not now?{" "}
        <button
          type="button"
          onClick={logout}
          data-cy="add-phone-signout"
          className="font-medium text-primary hover:underline"
        >
          Sign out
        </button>
      </p>
    </AuthShell>
  )
}
