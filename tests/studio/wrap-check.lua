-- Roblox Studio check of how the classic template wraps R6 and R15 (docs/WRAPPING.md).
-- Nothing is uploaded: the sheet is read from Studio's own content folder.
--
-- 1. Make the sheet:  node tests/studio/band-sheet.mjs rcg_bands.png
-- 2. Copy it to  <Studio install>\content\textures\rcg\rcg_bands.png
--    (Windows: %LOCALAPPDATA%\Roblox\Versions\version-...\content\textures\rcg\). A Studio update
--    replaces that folder, so copy it again after one.
-- 3. Run this script in the Command Bar of an empty place. Set the options first if you like, e.g.
--      _G.WrapMode = "pants"; _G.WrapShow = "upper"; _G.WrapYaw = 90
--    WrapMode: "shirt", "pants" or "both".  WrapShow (R15 only): "all", "upper" (upper torso, arms
--    and legs), "lower" (lower torso, lower arms and legs) or "ends" (hands and feet).
--    WrapYaw: degrees; 0 shows the fronts to a camera at -Z, 90 the characters' right sides.
-- 4. Look from -Z with a narrow field of view so the view is almost flat, for example
--      workspace.CurrentCamera.FieldOfView = 6
--      workspace.CurrentCamera.CFrame = CFrame.lookAt(Vector3.new(0, 3.5, -60), Vector3.new(0, 3.5, 0))
--    At that distance 1 stud is about 172 px on a 1080 px tall viewport.
-- R6 stands at x = -2.5 and R15 at x = +2.5; seen from -Z, R15 is on the left.
-- If Studio is minimized it stops drawing, and screenshots come out dark.
local Players = game:GetService("Players")
local Lighting = game:GetService("Lighting")
local SHEET = "rbxasset://textures/rcg/rcg_bands.png"
local mode, show, yaw = _G.WrapMode or "both", _G.WrapShow or "all", math.rad(_G.WrapYaw or 0)

-- Rigs are rebuilt every run: an R15 rig does not always redraw when its clothing is swapped.
local old = workspace:FindFirstChild("WrapCheck")
if old then old:Destroy() end
local folder = Instance.new("Folder")
folder.Name = "WrapCheck"
folder.Parent = workspace

local function rig(kind, name, x)
  local desc = Instance.new("HumanoidDescription")
  local grey = Color3.fromRGB(128, 128, 128)
  desc.HeadColor, desc.TorsoColor = grey, grey
  desc.LeftArmColor, desc.RightArmColor, desc.LeftLegColor, desc.RightLegColor = grey, grey, grey, grey
  local model = Players:CreateHumanoidModelFromDescription(desc, kind)
  model.Name = name
  for _, p in model:GetDescendants() do
    if p:IsA("BasePart") then p.Anchored = true end
  end
  if mode == "shirt" or mode == "both" then
    local s = Instance.new("Shirt"); s.ShirtTemplate = SHEET; s.Parent = model
  end
  if mode == "pants" or mode == "both" then
    local p = Instance.new("Pants"); p.PantsTemplate = SHEET; p.Parent = model
  end
  model.Parent = folder
  model:PivotTo(CFrame.new(x, 4, 0) * CFrame.Angles(0, yaw, 0))
  return model
end

rig(Enum.HumanoidRigType.R6, "R6", -2.5)
local r15 = rig(Enum.HumanoidRigType.R15, "R15", 2.5)

local groups = {
  upper = { UpperTorso = 1, RightUpperArm = 1, LeftUpperArm = 1, RightUpperLeg = 1, LeftUpperLeg = 1 },
  lower = { LowerTorso = 1, RightLowerArm = 1, LeftLowerArm = 1, RightLowerLeg = 1, LeftLowerLeg = 1 },
  ends = { RightHand = 1, LeftHand = 1, RightFoot = 1, LeftFoot = 1 },
}
if show ~= "all" then
  for _, p in r15:GetChildren() do
    if p:IsA("BasePart") and p.Name ~= "HumanoidRootPart" and p.Name ~= "Head" then
      p.Transparency = groups[show][p.Name] and 0 or 1
    end
  end
end

Lighting.GlobalShadows = false
Lighting.ClockTime = 12
Lighting.Ambient = Color3.fromRGB(170, 170, 170)
Lighting.OutdoorAmbient = Color3.fromRGB(170, 170, 170)
print(("wrap check: mode=%s show=%s yaw=%d"):format(mode, show, _G.WrapYaw or 0))
