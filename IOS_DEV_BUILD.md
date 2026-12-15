# Budowanie i uruchamianie Development Build na iPhone (iOS / AlarmKit)

Ten poradnik opisuje, jak uruchamiać i ponownie budować aplikację **Mobilki** na fizycznym iPhonie z pełną obsługą **iOS 26+ AlarmKit** (budzik działający przy zamkniętej aplikacji).

## Wymagania

- **macOS Sequoia 15.6+** oraz **Xcode 26.3+** (na Macach Intel wersja **Universal**) ze **Swift 6.2** i pobraną platformą **iOS 26 SDK** (`xcodebuild -downloadPlatform iOS`).
- **CocoaPods** (`pod`) dostępne w `PATH` (np. `~/.gem/ruby/2.6.0/bin`).
- Fizyczny iPhone podłączony kablem USB z włączonym **Trybem deweloperskim** (*Ustawienia → Prywatność i ochrona → Tryb deweloperski*).
- Zalogowane Apple ID w **Xcode → Settings (`⌘,`) → Accounts** z wygenerowanym certyfikatem **Apple Development**.

---

## 1. Codzienna praca nad kodem JS/TS (minigry, UI, logika)

Gdy zmieniasz wyłącznie kod w `Mobilki/src/`, nie trzeba ponownie budować aplikacji natywnej. Wystarczy uruchomić serwer Metro i otworzyć już zainstalowaną aplikację **Mobilki** na iPhonie:

```sh
cd Mobilki
npx expo start --dev-client
```

---

## 2. Ponowny pełny build i instalacja na iPhonie

Wykonaj, gdy:
- dodasz nową paczkę natywną,
- zmienisz konfigurację w `Mobilki/app.json` (uprawnienia, dźwięki, pluginy),
- po 7 dniach wygaśnie darmowy profil podpisywania Apple (Personal Team).

```sh
cd Mobilki
PATH="$HOME/.gem/ruby/2.6.0/bin:$PATH" npx expo run:ios --device "iPhone Jakub"
```

Jeśli zmieniałeś pluginy lub pliki audio w `Mobilki/app.json`, najpierw odśwież folder natywny `Mobilki/ios/`:

```sh
cd Mobilki
PATH="$HOME/.gem/ruby/2.6.0/bin:$PATH" npx expo prebuild --platform ios
```

---

## 3. Gdy pojawi się błąd profilu podpisywania (`No profiles for ...`)

Może się pojawić po `prebuild --clean` albo po wygaśnięciu darmowego profilu po 7 dniach. Wygeneruj profil automatycznie flagą `-allowProvisioningUpdates` z katalogu głównego repozytorium:

```sh
xcodebuild \
  -workspace "Mobilki/ios/Mobilki.xcworkspace" \
  -scheme Mobilki \
  -configuration Debug \
  -destination "id=00008120-000A4D891160C01E" \
  -allowProvisioningUpdates \
  COMPILER_INDEX_STORE_ENABLE=NO
```

Następnie zainstaluj i uruchom aplikację:

```sh
cd Mobilki
npx expo run:ios --no-install --device "iPhone Jakub"
```

*(Jeśli używasz innego iPhone’a, sprawdź jego identyfikator poleceniem `xcrun devicectl list devices` i podmień nazwę/ID.)*

---

## 4. Pierwsze uruchomienie na iPhonie (darmowe Apple ID)

Jeśli iOS zablokuje uruchomienie nowej instalacji komunikatem o niezaufanym deweloperze:

1. Na iPhonie wejdź w **Ustawienia → Ogólne → VPN i zarządzanie urządzeniami**.
2. Stuknij swój profil **Apple Development** → **Zaufaj** → potwierdź **Zaufaj**.
3. Otwórz aplikację **Mobilki** na ekranie głównym i połącz się z serwerem Metro.

---

## Wskazówka: stały `PATH` dla CocoaPods

Aby nie dopisywać `PATH="$HOME/.gem/ruby/2.6.0/bin:$PATH"` przy każdej komendzie, dodaj tę linię do `~/.zshrc`:

```sh
export PATH="$HOME/.gem/ruby/2.6.0/bin:$PATH"
```
