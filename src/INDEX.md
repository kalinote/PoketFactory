# 《口袋自动化工厂》模块与符号索引 (Auto-Generated)

此文件由 `build.py` 自动生成，供快速定位函数与常量所在模块，请勿手改。

## CSS 模块

- `src/css/layout.css` (342 lines)
- `src/css/inspector.css` (898 lines)
- `src/css/modals.css` (640 lines)

## JS 模块与顶层符号

### `src/js/constants.js` (1118 lines)
- **常量**: `COLS` (L3), `ROWS` (L4), `HUB_SIZE` (L5), `GAME_VERSION` (L6), `MIN_COMPAT_SAVE_VERSION` (L7), `SAVE_KEY` (L8), `DIR_ARROWS` (L12), `COSTS` (L14), `STORAGE_CAP` (L55), `PACKER_MAX_ITEMS` (L56), `PACKER_DEFAULT_INTERVAL` (L57), `PACKER_DEFAULT_COUNT` (L58), `BOTTLER_LIQ_L` (L59), `BOTTLER_GAS_SL` (L60), `BOTTLER_PULL_LIQ_LS` (L61), `BOTTLER_PULL_GAS_SLS` (L62), `STORAGE_OUT_TIME` (L63), `PIPE_CAP_L` (L64), `TANK_CAP_L` (L65), `TANK_SOLID_CAP` (L66), `LOW_MAX_BAR` (L67), `HIGH_MAX_BAR` (L68), `BELT_SPEED` (L69), `MINER_TIME` (L70), `SMELT_TIME` (L71), `CHAMBER_BASE_VOL_L` (L72), `CHAMBER_EXT_VOL_L` (L73), `PUMP_RATE_LS` (L74), `INTAKE_RATE_LS` (L75), `GAS_SEP_RATE_SLS` (L76), `ELECTROLYZER_WATER_LS` (L77), `STEAM_TRAP_RATE_LS` (L78), `VENT_RATE_SLS` (L79), `VALVE_RATES` (L80), `INTAKE_SPEED_PRESETS` (L81), `INTAKE_BASE_RPM` (L82), `INTAKE_MIN_RPM` (L83), `INTAKE_MAX_RPM` (L84), `SMELTER_MAX_TEMP_C` (L85), `REGULATOR_MAX_KW` (L86), `TURBINE_MAX_KW` (L87), `HYDRO_MAX_KW` (L88), `CELL_MAX_KW` (L89), `FURNACE_BURN_TIME` (L90), `FUEL_SPECS` (L92), `FUEL_BUF_CAP` (L95), `BAILOUT_COIN_FLOOR` (L96), `BAILOUT_INTERVAL_SEC` (L97), `CHAMBER_TEMP_PRESETS` (L98), `CAST_MOLDS` (L99), `CHAMBER_BACKPRESS_PRESETS` (L102), `CHAMBER_MOD_ROLES` (L103), `TANK_MOD_ROLES` (L109), `P_ATM_BAR` (L115), `GAS_R` (L116), `FLUIDS` (L118), `MERGER_MODES` (L325), `POWER_DEMAND` (L334), `SOLAR_OUTPUT` (L346), `COAL_GEN_OUTPUT` (L347), `COAL_BURN_TIME` (L348), `RELAY_RANGE` (L349), `TERMINAL_LINK_RANGE` (L350), `TERMINAL_SUPPLY_RADIUS` (L351), `TOOL_HINTS` (L353), `AMBIENT_TEMP` (L396), `HEAT_PIPE_CONDUCT_K` (L397), `HEAT_PIPE_HOP_LOSS` (L398), `HEAT_PIPE_AMBIENT_LOSS` (L399), `HX_AIR_EXCHANGE_K` (L400), `ITEMS` (L411), `EMERGENT_RULES` (L682), `ELECTROCHEM_SYSTEMS` (L1029), `CHEMICAL_REACTIONS` (L1064), `ASSEMBLER_RECIPES` (L1097), `BASE_ORDERS` (L1103), `FLUID_HUB_VALUE` (L1113)
- **函数 (23)**: `formatPower` (L402), `getSubstancePhasePoints` (L429), `getMatterState` (L452), `formatTemp` (L462), `tempColor` (L466), `coolTemp` (L474), `isNearWater` (L484), `getTileBaseTemp` (L492), `getTileThermalCap` (L498), `initEnvTempGrid` (L507), `getEnvTemp` (L515), `addEnvHeat` (L521), `getEnvWindSpeed` (L529), `coolAndEmitEnvHeat` (L534), `stepEnvironmentTemperature` (L546), `storageItemKey` (L624), `storageItemTemp` (L628), `itemLabel` (L632), `getItemVolumeCm3` (L638), `formatVolume` (L644), `getBeltItemMetrics` (L657), `formatMass` (L668), `getReactionByOutput` (L1092)

### `src/js/substances.js` (557 lines)
- **常量**: `K_ZERO` (L2), `AMBIENT_K` (L3), `P_ATM_ABS` (L4), `SUBSTANCES` (L10), `SUBSTANCE_LIST` (L194), `SUBSTANCE_ALIASES` (L197), `FORMS` (L219), `FORM_LIST` (L227), `ENTITY_OVERRIDES` (L230), `TAG_LABELS` (L244)
- **函数 (15)**: `cToK` (L6), `kToC` (L7), `resolveSubstanceId` (L212), `getSubstancePhasePointsK` (L254), `getSubstancePhase` (L277), `getSubstancePhaseAtC` (L296), `normalizeComp` (L301), `compSignature` (L324), `inferEntityFormAndComp` (L330), `hexToRgbTuple` (L354), `cloneSolidMat` (L360), `evalSolidEntity` (L387), `buildCastMaterial` (L513), `matchEntityPredicate` (L520), `formatEntityTags` (L554)

### `src/js/progression.js` (725 lines)
- **常量**: `MAIN_STAGES` (L1), `ENG_PERKS` (L60), `CONTRACT_POOL` (L70), `BIOMES` (L89), `BASE_TILE` (L608)
- **函数 (27)**: `hashSeed` (L103), `mulberry32` (L112), `randomSeedString` (L121), `generateMapFromSeed` (L134), `getObstacle` (L403), `ensureAudio` (L411), `playTone` (L423), `sfxPlace` (L440), `sfxRotate` (L441), `sfxDemolish` (L442), `sfxCoin` (L443), `sfxOrder` (L444), `isPlaceableBuildingTool` (L485), `hasHoverPreview` (L489), `hasTerminalCoverage` (L493), `evaluatePlacement` (L505), `getActiveInspectorBottomOcclusion` (L620), `clampCamera` (L633), `ensureSelectedVisibleAboveInspector` (L651), `centerCamera` (L665), `zoomAround` (L679), `updateZoomLabel` (L692), `inBounds` (L698), `keyOf` (L702), `isHub` (L706), `getOre` (L710), `makeEmptyGrid` (L714)

### `src/js/entities.js` (1679 lines)
- **函数 (91)**: `createBuilding` (L1), `isThermalChamber` (L242), `isPowerFacility` (L246), `isConsumerMachine` (L250), `getBuildingPowerDemand` (L254), `hasAdjacentChamber` (L264), `getAdjacentChamberHosts` (L274), `getChamberExtensions` (L292), `getChamberHost` (L315), `getChamberStats` (L343), `getChamberSolidOutMask` (L368), `getChamberGasOutMask` (L374), `getChamberFuelInMask` (L380), `syncLegacyChamberDirs` (L386), `isChamberDirSolidOut` (L404), `isChamberDirGasOut` (L407), `isChamberDirFuelIn` (L410), `getPortFilterList` (L413), `setPortFilterList` (L417), `togglePortFilterKey` (L438), `countBuildingPortFilters` (L445), `rotatePortFiltersCW` (L453), `setChamberPortRole` (L463), `getTankClusterClaimedFluids` (L486), `isTankPortFluidAllowed` (L501), `filterTankPortFluidMap` (L508), `getGasSepOutMask` (L520), `isHxFluidOpen` (L531), `isPortClosed` (L537), `isTank` (L541), `hasAdjacentTank` (L545), `getTankHost` (L555), `getAdjacentTankHosts` (L578), `getTankExtensions` (L595), `getTankStats` (L618), `isBeltType` (L642), `isPipeType` (L646), `isHeatPipe` (L650), `isThermalConduit` (L654), `isDragPipeTool` (L658), `isFluidContainer` (L662), `canHeatConductTarget` (L666), `isHeatPortLockedDir` (L671), `getHeatPortLockedMask` (L685), `resolveThroughBridge` (L693), `resolveFluidSourceAcrossBridge` (L708), `isIncomingBeltAt` (L723), `canBuildingOutputSolidToDir` (L731), `getEndpointTransportKinds` (L749), `getBridgeAxisInfo` (L783), `getPressureTier` (L809), `getMaxBarForType` (L815), `getFluidCap` (L819), `getGasCapSL` (L823), `ensureFluidsMap` (L828), `getFluidMapKind` (L838), `getFluidTotal` (L845), `getLiquidTotal` (L853), `getGasTotal` (L861), `getPhaseSubMap` (L869), `getEffectiveFluidDensity` (L877), `getTankPortPressure` (L890), `getTankVerticalLayers` (L906), `getPrimaryFluidKey` (L977), `syncLegacyFluidFields` (L985), `getFluidPhasePoints` (L999), `getFluidMatterState` (L1005), `applyPressureThermalEffect` (L1021), `inferPipeDir` (L1039), `circleIntersectsTile` (L1051), `recomputePowerGrid` (L1066), `recordBuildingWork` (L1200), `getBuildingEfficiencyInfo` (L1212), `getOrderSpec` (L1255), `mapLegacyOrderIndexToStage` (L1266), `hasPerk` (L1274), `rollPerkChoices` (L1278), `pickContractTemplate` (L1289), `ensureFreeContracts` (L1296), `refreshFreeContracts` (L1310), `openPerkChoiceModal` (L1330), `getCurrentStageSpec` (L1364), `getGoalProgressValue` (L1382), `isGoalComplete` (L1393), `formatGoalProgressText` (L1397), `getStageSummary` (L1415), `advanceStageIfComplete` (L1433), `recordStageSolidDelivery` (L1474), `deliverFluidToHub` (L1492), `tickStageSteadyGoals` (L1543), `setupStarterFactory` (L1592)

### `src/js/save.js` (1292 lines)
- **常量**: `BTYPE_LIST` (L305), `FLUID_LIST` (L306), `RECIPE_LIST` (L307), `ITEM_LIST` (L308)
- **函数 (9)**: `saveGame` (L1), `loadGame` (L41), `crc8` (L358), `toBase64Url` (L369), `fromBase64Url` (L375), `deflateRaw` (L384), `inflateRaw` (L398), `encodeSaveString` (L408), `decodeAndApplySaveString` (L838)

### `src/js/ui_observe.js` (2191 lines)
- **常量**: `TELEMETRY_MAX` (L321)
- **函数 (21)**: `showToast` (L3), `updateHUD` (L11), `openHubStatsModal` (L62), `updateTerrainInspector` (L110), `getChamberFilterCandidates` (L208), `renderChamberPortFilters` (L269), `hasObserveView` (L323), `hasPortConfig` (L326), `syncInspectorTabUI` (L332), `resolveStatsTarget` (L407), `captureBuildingSnapshot` (L420), `sampleAllBuildingsTelemetry` (L501), `getBuildingCompositionSlices` (L517), `getStatsMetricsForBuilding` (L558), `getComparisonBarsForMetric` (L671), `getPieSlicesForMetric` (L703), `renderBuildingStatsChart` (L726), `getLayerDisplayColor` (L1014), `renderTankObserveView` (L1024), `drawObserveCallout` (L1497), `drawGenericBuildingObserve` (L1539)

### `src/js/ui_inspector.js` (795 lines)
- **函数 (3)**: `createSliderInputControl` (L1), `updateInspector` (L79), `updateInspectorImpl` (L89)

### `src/js/world_ops.js` (660 lines)
- **常量**: `SUB_TO_LIQUID_KEY` (L289)
- **函数 (22)**: `canAfford` (L2), `evacuatePipeFluidsToNeighbors` (L7), `placeAt` (L81), `demolishAt` (L155), `getBoxBounds` (L173), `getBuildingsInBox` (L182), `clearBoxSelection` (L195), `updateBatchDemolishBar` (L207), `executeBatchDemolish` (L225), `spawnFloatText` (L255), `spawnSpark` (L268), `isMoltenFluidKey` (L285), `substanceToPoolKey` (L294), `getPipeThermalFlowFactor` (L298), `tryRemeltComposedSolids` (L328), `deliverItem` (L359), `tryInsertItem` (L401), `rotateMaskCW` (L600), `getStorageForcedInputMask` (L608), `getEffectiveStorageOutMask` (L622), `getMergerSide` (L627), `getConnectedMergerSides` (L634)

### `src/js/sim_step.js` (3478 lines)
- **函数 (2)**: `stepExposedItemThermals` (L3), `stepSimulation` (L26)

### `src/js/ui_ports.js` (1980 lines)
- **常量**: `PORT_MACHINE_META` (L559), `PORT_NB_SHORT` (L576)
- **函数 (32)**: `updateTerrainInspectorStatusOnly` (L1), `updateInspectorStatusOnly` (L27), `renderReactionBox` (L422), `renderReactionPickerList` (L486), `getMachineForcedInMask` (L545), `getNeighborPortTag` (L588), `getPortDirArrow` (L598), `getSubstanceInfo` (L610), `buildPortFilterBadgeHTML` (L616), `hidePortConfigDrawer` (L624), `ensureSelectedPortDir` (L629), `getSmartRecommendedKeys` (L639), `renderPortConfigDrawer` (L763), `renderPortCrossDiagram` (L922), `renderPortsTabView` (L962), `renderChamberPortBarCommon` (L976), `renderSmelterPortBar` (L1088), `renderChamberExtPortBar` (L1092), `renderTankPortBar` (L1096), `renderGasSepPortBar` (L1197), `renderElectrolyzerPortBar` (L1312), `renderBeltItemBox` (L1389), `renderStoragePortBar` (L1445), `renderPipePortBar` (L1519), `renderHeatPipePortBar` (L1590), `renderHeatExchangerPortBar` (L1666), `removeStorageItems` (L1787), `renderStorageInventoryBox` (L1810), `stepParticles` (L1909), `resizeCanvas` (L1928), `drawRoundedRect` (L1950), `getBeltInputs` (L1960)

### `src/js/render.js` (2314 lines)
- **常量**: `SPRITE_SIZE` (L247)
- **函数 (8)**: `strokeBeltGeometry` (L1), `drawBeltChevrons` (L53), `drawArrow` (L115), `drawItem` (L130), `bakeChassisBase` (L250), `getBuildingSprite` (L287), `ensureTerrainCache` (L495), `render` (L632)

### `src/js/input_guide.js` (2522 lines)
- **常量**: `MENU_CATEGORIES` (L468), `WIKI_ELEMENTS` (L1768)
- **函数 (35)**: `getTileFromEvent` (L2), `dirBetween` (L11), `endPointer` (L321), `handleSingleTap` (L425), `findCatForTool` (L516), `renderSubMenu` (L524), `syncMenuUI` (L549), `updateCanvasCursor` (L556), `selectTool` (L580), `formatEmergentRuleFormula` (L734), `getAllRecipes` (L769), `itemChipHtml` (L852), `collectRawRequirements` (L860), `buildStepChainText` (L872), `renderGoalsTab` (L889), `renderRecipesTab` (L1004), `renderBlueprintContainer` (L1120), `drawMiniMapBlueprint` (L1137), `bindGuideBlueprintCanvas` (L1419), `getGuideBuildings` (L1450), `renderGuideTab` (L1686), `fmtTempVal` (L1778), `renderPhaseCurveSvg` (L1783), `getWikiEntries` (L1927), `renderWikiTab` (L2083), `switchGuideTab` (L2128), `openGuideModal` (L2143), `openRecipeDetail` (L2148), `openSeedModal` (L2206), `fallbackCopy` (L2240), `refreshExportCode` (L2269), `openPrimaryMenuCat` (L2357), `handleRightClickCancel` (L2381), `cancelRightDemolish` (L2413), `startRightDemolishAt` (L2421)

### `src/js/main.js` (55 lines)
- **常量**: `FIXED_SIM_DT` (L4)
- **函数 (1)**: `loop` (L7)
