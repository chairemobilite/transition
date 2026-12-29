/*
 * Copyright 2025, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import React from 'react';
import Collapsible from 'react-collapsible';
import { createRoot, type Root } from 'react-dom/client';
import { withTranslation, type WithTranslation } from 'react-i18next';
import { Tab, Tabs, TabList, TabPanel } from 'react-tabs';
import { faCheckCircle } from '@fortawesome/free-solid-svg-icons/faCheckCircle';
import { faFileDownload } from '@fortawesome/free-solid-svg-icons/faFileDownload';
import _get from 'lodash/get';
import _cloneDeep from 'lodash/cloneDeep';
import _toString from 'lodash/toString';
import moment from 'moment';
import Loader from 'react-spinners/BeatLoader';
import { featureCollection as turfFeatureCollection } from '@turf/turf';
import type * as maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';

import InputString from 'chaire-lib-frontend/lib/components/input/InputString';
import InputStringFormatted from 'chaire-lib-frontend/lib/components/input/InputStringFormatted';
import InputSelect from 'chaire-lib-frontend/lib/components/input/InputSelect';
import InputRadio from 'chaire-lib-frontend/lib/components/input/InputRadio';
import InputWrapper from 'chaire-lib-frontend/lib/components/input/InputWrapper';
import Button from 'chaire-lib-frontend/lib/components/input/Button';
import { default as FormErrors } from 'chaire-lib-frontend/lib/components/pageParts/FormErrors';
import DownloadsUtils from 'chaire-lib-frontend/lib/services/DownloadsService';
import { ChangeEventsForm, type ChangeEventsState } from 'chaire-lib-frontend/lib/components/forms/ChangeEventsForm';
import LoadingPage from 'chaire-lib-frontend/lib/components/pages/LoadingPage';
import type { MapUpdateLayerEventType } from 'chaire-lib-frontend/lib/services/map/events/MapEventsCallbacks';

import Preferences from 'chaire-lib-common/lib/config/Preferences';
import type { TranslatableMessage } from 'chaire-lib-common/lib/utils/TranslatableMessage';
import { mpsToKph, kphToMps } from 'chaire-lib-common/lib/utils/PhysicsUtils';
import { roundToDecimals } from 'chaire-lib-common/lib/utils/MathUtils';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import { _toInteger } from 'chaire-lib-common/lib/utils/LodashExtensions';
import { _toBool } from 'chaire-lib-common/lib/utils/LodashExtensions';
import {
    secondsSinceMidnightToTimeStr,
    secondsToMinutes,
    minutesToSeconds
} from 'chaire-lib-common/lib/utils/DateTimeUtils';
import type { EventManager } from 'chaire-lib-common/lib/services/events/EventManager';

import TransitAccessibilityMapRouting, {
    MAX_DELTA_MINUTES,
    MAX_DELTA_INTERVAL_MINUTES,
    MIN_WALKING_SPEED_KPH,
    MAX_WALKING_SPEED_KPH
} from 'transition-common/lib/services/accessibilityMap/TransitAccessibilityMapRouting';
import type { TransitAccessibilityMapComparisonResult } from 'transition-common/lib/services/accessibilityMap/TransitAccessibilityMapResult';

import { calculateAccessibilityMap, calculateAccessibilityMapComparison } from '../../../services/routing/RoutingUtils';
import AccessibilityComparisonStatsComponent from './AccessibilityComparisonStatsComponent';
import { comparisonModes } from './comparisonModes';
import AccessibilityMapCoordinatesComponent from '../accessibilityMap/widgets/AccessibilityMapCoordinateComponent';
import TimeOfTripComponent from '../transitRouting/widgets/TimeOfTripComponent';
import TransitRoutingBaseComponent from '../transitRouting/widgets/TransitRoutingBaseComponent';
import LocationModeColorInfo from './widgets/LocationModeColorInfo';
import ScenarioModeColorInfo from './widgets/ScenarioModeColorInfo';
import type { RoutingEngineCapabilities } from 'chaire-lib-common/lib/services/routing/RoutingService';

export interface AccessibilityComparisonFormProps extends WithTranslation {
    addEventListeners?: () => void;
    removeEventListeners?: () => void;
    availableRoutingCapabilities: RoutingEngineCapabilities[];
    fileUploader?: any;
    fileImportRef?: any;
}

type TransitAccessibilityMapWithPolygonAndTimeResult = TransitAccessibilityMapComparisonResult & {
    travelTime?: number;
};

interface AccessibilityComparisonFormState extends ChangeEventsState<TransitAccessibilityMapRouting> {
    currentPolygons?: {
        result1: FeatureCollection;
        result2: FeatureCollection;
    };
    alternateScenarioRouting: TransitAccessibilityMapRouting;
    scenarioCollection: any;
    dataSourceCollection: any;
    loading: boolean;
    routingErrors?: TranslatableMessage[];
    geojsonDownloadUrl: string | null;
    jsonDownloadUrl: string | null;
    csvDownloadUrl: string | null;
    selectedMaxTime: number;
    possibleMaxTimes: { value: string }[];
    displayMaxTimeSelect: boolean;
    finalMap: TransitAccessibilityMapWithPolygonAndTimeResult[];
    currentFinalMapIndex: number;
    contextMenu: HTMLElement | null;
    contextMenuRoot: Root | undefined;
    alternateScenario1Id?: string;
    alternateScenario2Id?: string;
    intersectionLocationColor: string;
    intersectionPolygonColor: string;
    comparisonLocation1Color: string;
    comparisonPolygon1Color: string;
    comparisonLocation2Color: string;
    comparisonPolygon2Color: string;
}

class AccessibilityComparisonForm extends ChangeEventsForm<
    AccessibilityComparisonFormProps,
    AccessibilityComparisonFormState
> {
    calculateRoutingNonce = new Object();

    constructor(props) {
        super(props);

        const routingEngine = new TransitAccessibilityMapRouting(
            _cloneDeep(_get(Preferences.current, 'transit.routing.transitAccessibilityMap'))
        );
        const routingEngine2 = new TransitAccessibilityMapRouting(
            _cloneDeep(_get(Preferences.current, 'transit.routing.transitAccessibilityMap'))
        );

        this.state = {
            object: routingEngine,
            alternateScenarioRouting: routingEngine2,
            scenarioCollection: serviceLocator.collectionManager.get('scenarios'),
            dataSourceCollection: serviceLocator.collectionManager.get('dataSources'),
            loading: false,
            geojsonDownloadUrl: null,
            jsonDownloadUrl: null,
            csvDownloadUrl: null,
            formValues: {
                selectedMode: 'scenarios'
            },
            selectedMaxTime: 0,
            possibleMaxTimes: [],
            displayMaxTimeSelect: false,
            finalMap: [],
            currentFinalMapIndex: 0,
            alternateScenario1Id: '',
            alternateScenario2Id: '',
            contextMenu: null,
            contextMenuRoot: undefined,
            intersectionLocationColor: Preferences.get(
                'transit.routing.transitAccessibilityMap.intersectionLocationColor'
            ),
            intersectionPolygonColor: Preferences.get(
                'transit.routing.transitAccessibilityMap.intersectionPolygonColor'
            ),
            comparisonLocation1Color: Preferences.get(
                'transit.routing.transitAccessibilityMap.comparisonLocation1Color'
            ),
            comparisonPolygon1Color: Preferences.get('transit.routing.transitAccessibilityMap.comparisonPolygon1Color'),
            comparisonLocation2Color: Preferences.get(
                'transit.routing.transitAccessibilityMap.comparisonLocation2Color'
            ),
            comparisonPolygon2Color: Preferences.get('transit.routing.transitAccessibilityMap.comparisonPolygon2Color')
        };

        this.displayMap = this.displayMap.bind(this);
        this.calculateRouting = this.calculateRouting.bind(this);
        this.onScenarioCollectionUpdate = this.onScenarioCollectionUpdate.bind(this);
        this.onDataSourceCollectionUpdate = this.onDataSourceCollectionUpdate.bind(this);

        routingEngine.updatePointColor(this.state.intersectionLocationColor);
        if (routingEngine.hasLocation()) {
            (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
                layerName: 'accessibilityMapPoints',
                data: routingEngine.locationToGeojson()
            });
        }
    }

    onScenarioCollectionUpdate() {
        const scenarioCollection = serviceLocator.collectionManager.get('scenarios');
        this.setState({ scenarioCollection });

        // If a previously selected scenario was deleted, the current scenario ID will remain but the scenario itself will no longer exist, leading to an error.
        // In that case, change it to undefined.
        if (!scenarioCollection) {
            return;
        }
        const routing = this.state.object;
        const alternateRouting = this.state.alternateScenarioRouting;
        const scenarioId1 = routing.attributes.scenarioId;
        const scenario1 = scenarioCollection.getById(scenarioId1);
        if (scenarioId1 !== undefined && scenario1 === undefined) {
            routing.set('scenarioId', undefined);
            this.onValueChange('alternateScenario1Id', { value: undefined });
        }

        const scenarioId2 = alternateRouting.attributes.scenarioId;
        const scenario2 = scenarioCollection.getById(scenarioId2);
        if (scenarioId2 !== undefined && scenario2 === undefined) {
            alternateRouting.set('scenarioId', undefined);
            this.onValueChange('alternateScenario2Id', { value: undefined });
        }
    }

    onDataSourceCollectionUpdate() {
        const dataSourceCollection = serviceLocator.collectionManager.get('dataSources');
        this.setState({ dataSourceCollection });

        // If we previously selected yes for calculating population and then delete all our data sources, the choice widget will disappear while the calculatePopulation value will still be at true.
        // We use this to hard code it to false and the data source name to an empty string if we detect it to be true while there are no data sources.
        if (!dataSourceCollection) {
            return;
        }
        const zonesDataSources = this.getZonesDataSource(dataSourceCollection);
        const routing = this.state.object;
        const alternateRouting = this.state.alternateScenarioRouting;

        if (zonesDataSources.length === 0 && routing.attributes.calculatePopulation) {
            this.updateBothRoutingEngines('calculatePopulation', { value: false }, alternateRouting);
            this.updateBothRoutingEngines('populationDataSourceName', { value: '' }, alternateRouting);
        }
    }

    async calculateRouting(refresh = false) {
        const localNonce = (this.calculateRoutingNonce = new Object());
        const isCancelled = () => localNonce !== this.calculateRoutingNonce;
        const routing = this.state.object;
        const alternateRouting = this.state.alternateScenarioRouting;
        serviceLocator.eventManager.emit('progress', { name: 'CalculateAccessibilityMap', progress: 0.0 });
        this.setState({ loading: true });
        try {
            const scenario1Name = routing.attributes.scenarioId
                ? this.state.scenarioCollection.getById(routing.attributes.scenarioId).get('name')
                : '';
            const currentResult1 = await calculateAccessibilityMap(routing, refresh, {
                isCancelled,
                additionalProperties: { scenarioName: scenario1Name }
            });
            if (isCancelled()) {
                return;
            }

            const scenario2Name = alternateRouting.attributes.scenarioId
                ? this.state.scenarioCollection.getById(routing.attributes.scenarioId).get('name')
                : '';
            const currentResult2 = await calculateAccessibilityMap(alternateRouting, refresh, {
                isCancelled,
                additionalProperties: { scenarioName: scenario2Name }
            });
            if (isCancelled()) {
                return;
            }

            const numberOfPolygons = routing.attributes.numberOfPolygons as number;

            const polygonColors = {
                intersectionColor: this.state.intersectionPolygonColor,
                scenario1Minus2Color: this.state.comparisonPolygon1Color,
                scenario2Minus1Color: this.state.comparisonPolygon2Color
            };

            const mapComparison = await calculateAccessibilityMapComparison(
                currentResult1.polygons,
                currentResult2.polygons,
                numberOfPolygons,
                polygonColors
            );

            const finalMap: TransitAccessibilityMapWithPolygonAndTimeResult[] = [];

            for (let i = 0; i < numberOfPolygons; i++) {
                const singleMap = mapComparison[i];

                const travelTime =
                    numberOfPolygons === 1
                        ? routing.attributes.maxTotalTravelTimeSeconds
                        : Number(this.state.possibleMaxTimes[i].value);

                finalMap.push({ polygons: singleMap.polygons, travelTime });
            }

            this.setState(
                {
                    finalMap,
                    currentPolygons: {
                        result1: currentResult1.polygons,
                        result2: currentResult2.polygons
                    },
                    currentFinalMapIndex: 0
                },
                this.displayMap
            ); //Function is put in callback, otherwise the map will try to display before the state is updated and throw an error.
            this.removePolygons(false);
        } catch {
            this.setState({
                routingErrors: ['main:errors:ErrorCalculatingAccessibilityMap']
            });
        } finally {
            serviceLocator.eventManager.emit('progress', { name: 'CalculateAccessibilityMap', progress: 1.0 });
            this.setState({ loading: false });
        }
    }

    toggleMapByMaxTime() {
        this.removePolygons(false);
        const selectedMaxTime = this.state.selectedMaxTime;
        if (selectedMaxTime === 0) {
            return;
        }

        const finalMap = this.state.finalMap;

        for (let i = 0; i < finalMap.length; i++) {
            if (selectedMaxTime === finalMap[i].travelTime) {
                this.setState(
                    {
                        currentFinalMapIndex: i
                    },
                    this.displayMap
                );
                return;
            }
        }
    }

    removePolygons(removeCurrentResult: boolean = true) {
        (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
            layerName: 'accessibilityMapPolygons',
            data: turfFeatureCollection([])
        });
        (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
            layerName: 'accessibilityMapPolygonStrokes',
            data: turfFeatureCollection([])
        });
        this.setState({
            loading: false
        });
        if (removeCurrentResult) {
            this.setState({
                currentPolygons: undefined,
                finalMap: [],
                currentFinalMapIndex: 0
            });
        }
    }
    private colorizePolygons(
        polygonsByCategory: TransitAccessibilityMapComparisonResult['polygons']
    ): GeoJSON.FeatureCollection<GeoJSON.MultiPolygon> {
        const withColor = (features: GeoJSON.Feature<GeoJSON.MultiPolygon>[], color: string) =>
            features.map((feature) => ({
                ...feature,
                properties: { ...feature.properties, color }
            }));

        return turfFeatureCollection([
            ...withColor(polygonsByCategory.intersection, this.state.intersectionPolygonColor),
            ...withColor(polygonsByCategory.scenario1Minus2, this.state.comparisonPolygon1Color),
            ...withColor(polygonsByCategory.scenario2Minus1, this.state.comparisonPolygon2Color)
        ]);
    }

    displayMap() {
        const currentResult = this.state.finalMap.at(this.state.currentFinalMapIndex);
        if (!currentResult) {
            // No map to render. Normal if the user hasn't calculated a comparison yet
            return;
        }
        const polygons = this.colorizePolygons(currentResult.polygons);

        (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
            layerName: 'accessibilityMapPolygons',
            data: polygons
        });
        (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
            layerName: 'accessibilityMapPolygonStrokes',
            data: polygons
        });

        this.setState({
            geojsonDownloadUrl: DownloadsUtils.generateJsonDownloadUrl(polygons),
            loading: false
        });
    }

    componentDidMount() {
        this.onScenarioCollectionUpdate();
        this.onDataSourceCollectionUpdate();

        const contextMenu = document.getElementById('tr__main-map-context-menu');
        this.setState({
            contextMenu,
            contextMenuRoot: contextMenu ? createRoot(contextMenu) : undefined
        });
        serviceLocator.eventManager.on('collection.update.scenarios', this.onScenarioCollectionUpdate);
        serviceLocator.eventManager.on('collection.update.dataSources', this.onDataSourceCollectionUpdate);
        serviceLocator.eventManager.on('map.showMapComparisonContextMenu', this.showContextMenu);
    }

    componentWillUnmount() {
        serviceLocator.eventManager.off('collection.update.scenarios', this.onScenarioCollectionUpdate);
        serviceLocator.eventManager.off('collection.update.dataSources', this.onDataSourceCollectionUpdate);
        serviceLocator.eventManager.off('map.showMapComparisonContextMenu', this.showContextMenu);
    }

    getDurations() {
        const routing = this.state.object;
        const maxDuration = routing.attributes.maxTotalTravelTimeSeconds as number;
        const numberOfPolygons = routing.attributes.numberOfPolygons as number;
        const durations: any[] = [];
        for (let i = numberOfPolygons; i > 0; i--) {
            const timeInSeconds = Math.ceil((i * maxDuration) / numberOfPolygons);
            const timeInMinutes = secondsToMinutes(timeInSeconds) as number;
            durations.push({ value: timeInMinutes.toString() });
        }
        this.setState({ possibleMaxTimes: durations });
    }

    validateNumberOfPolygons() {
        const routing = this.state.object;
        const maxDuration = routing.attributes.maxTotalTravelTimeSeconds;
        const numberOfPolygons = routing.attributes.numberOfPolygons;
        if (typeof numberOfPolygons !== 'number' || numberOfPolygons <= 1) {
            this.setState({ displayMaxTimeSelect: false });
            this.setState({ possibleMaxTimes: [] });
            return;
        }

        // We do not want the number of poygons to be larger than the number of minutes, hence why we divide the time by 60.
        if (typeof maxDuration !== 'number' || maxDuration / 60 < numberOfPolygons) {
            this.setState({ displayMaxTimeSelect: false });
            this.setState({ possibleMaxTimes: [] });
            return;
        }

        this.setState({ displayMaxTimeSelect: true });
        this.getDurations();
    }

    onValueChange(path: string, newValue: { value: any; valid?: boolean } = { value: null, valid: true }) {
        this.setState({ routingErrors: [] }); //When a value is changed, remove the current routingErrors to stop displaying them.
        super.onValueChange(path, newValue);
    }

    // FIXME: We only want this menu to be available when the comparison mode is locations, so we include it here instead of AccessibilityMapSectionMapEvents.ts.
    // We should find a way to move this function to the events file.
    private showContextMenu = (e: maplibregl.MapMouseEvent, elements) => {
        if (this.state.formValues.selectedMode !== 'locations') {
            return;
        }
        const contextMenu = this.state.contextMenu;
        if (!contextMenu || !this.state.contextMenuRoot) {
            return;
        }
        contextMenu.style.left = e.point.x + 'px';
        contextMenu.style.top = e.point.y + 'px';
        contextMenu.style.display = 'block';

        this.state.contextMenuRoot.render(
            <ul>
                {elements.map((element) => (
                    <li
                        key={element.key ? element.key : element.title}
                        style={{ display: 'block', padding: '5px' }}
                        onClick={() => {
                            element.onClick();
                            contextMenu.style.display = 'none';
                        }}
                        onMouseOver={() => element.onHover && element.onHover()}
                    >
                        {this.props.t(element.title)}
                    </li>
                ))}
            </ul>
        );
    };

    private onTripTimeChange = (
        time: { value: any; valid?: boolean },
        timeType: 'departure' | 'arrival',
        alternateRouting: TransitAccessibilityMapRouting
    ) => {
        const timeAttribute =
            timeType === 'departure' ? 'departureTimeSecondsSinceMidnight' : 'arrivalTimeSecondsSinceMidnight';
        this.updateBothRoutingEngines(timeAttribute, time, alternateRouting);
    };

    private updateBothRoutingEngines = (
        path: string,
        newValue: { value: any; valid?: boolean },
        alternateRouting: TransitAccessibilityMapRouting
    ) => {
        this.onValueChange(path, newValue);
        if (newValue.valid || newValue.valid === undefined) {
            alternateRouting.attributes[path] = newValue.value;
        }
    };

    private onUpdateCoordinatesForBothEngines = (
        coordinates?: GeoJSON.Position,
        checkIfHasLocation: boolean = false
    ) => {
        if (coordinates === undefined) {
            return;
        }

        const routing = this.state.object;
        const routingAlternate = this.state.alternateScenarioRouting;
        // We want to check if there is already a location when dragging the point, to avoid bugs with the location being undefined.
        // This is unnecessary when clicking the map, as the location is directly set no matter what.
        if (checkIfHasLocation ? routing.hasLocation() : true) {
            routing.setLocation(coordinates);
            routingAlternate.setLocation(coordinates, false);
            (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
                layerName: 'accessibilityMapPoints',
                data: routing.locationToGeojson()
            });
            this.removePolygons();
        }
    };

    private updateCoordinatesForOneEngine = (
        routingEngine: TransitAccessibilityMapRouting,
        locationName: string,
        coordinates?: GeoJSON.Position,
        checkIfHasLocation: boolean = false
    ) => {
        if (coordinates === undefined) {
            return;
        }

        if (checkIfHasLocation ? routingEngine.hasLocation() : true) {
            routingEngine.setLocation(coordinates, false, locationName);
            (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
                layerName: 'accessibilityMapPoints',
                data: this.bothLocationsToGeojson()
            });
            this.removePolygons();
        }
    };

    private onUpdateCoordinatesForMainRoutingEngine = (
        coordinates?: GeoJSON.Position,
        checkIfHasLocation?: boolean
    ) => {
        const routing = this.state.object;
        this.updateCoordinatesForOneEngine(routing, 'accessibilityMapLocation', coordinates, checkIfHasLocation);
    };

    private onUpdateCoordinatesForAlternateRoutingEngine = (
        coordinates?: GeoJSON.Position,
        checkIfHasLocation?: boolean
    ) => {
        const routingAlternate = this.state.alternateScenarioRouting;
        this.updateCoordinatesForOneEngine(
            routingAlternate,
            'accessibilityMapLocation2',
            coordinates,
            checkIfHasLocation
        );
    };

    private bothLocationsToGeojson(): GeoJSON.FeatureCollection<GeoJSON.Point> {
        const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
        // We start with the second engine so that the first location will be visually above the second when the two points are overlapping.
        const routingAlternate = this.state.alternateScenarioRouting;
        const location2 = routingAlternate.attributes.locationGeojson;
        if (location2) {
            features.push(location2);
        }
        const routing = this.state.object;
        const location1 = routing.attributes.locationGeojson;
        if (location1) {
            features.push(location1);
        }
        return {
            type: 'FeatureCollection',
            features
        };
    }

    private savePreferenceColor(colorToChange: string, newColor: string) {
        Preferences.update(
            { [`transit.routing.transitAccessibilityMap.${colorToChange}`]: newColor },
            serviceLocator.socketEventManager
        );
    }

    private updatePolygonColor = (colorToChange: string, newColor: string) => {
        this.setState({ [colorToChange]: newColor } as any, this.displayMap);
        this.savePreferenceColor(colorToChange, newColor);
    };

    private updatePointColor = (colorToChange: string, newColor: string) => {
        this.setState({ [colorToChange]: newColor } as any);
        this.savePreferenceColor(colorToChange, newColor);
        this.applyPointColor(colorToChange, newColor);
    };

    private applyPointColor(colorToChange: string, newColor: string) {
        const routing = this.state.object;
        const alternateRouting = this.state.alternateScenarioRouting;

        if (colorToChange === 'comparisonLocation1Color' || colorToChange === 'intersectionLocationColor') {
            routing.updatePointColor(newColor);
        }
        if (colorToChange === 'comparisonLocation2Color' || colorToChange === 'intersectionLocationColor') {
            alternateRouting.updatePointColor(newColor);
        }

        const data =
            colorToChange === 'intersectionLocationColor' ? routing.locationToGeojson() : this.bothLocationsToGeojson();
        (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>('map.updateLayer', {
            layerName: 'accessibilityMapPoints',
            data
        });
    }

    // Takes in a color string of the rgba format and returns a new one with the same rgb values but the inputed alpha value.
    // Necessary for the stats component. We want to pass the polygons colors as props to color some text in the results table, but the colors for those are transparent, while we want to text to be opaque.
    private changeAlphaValue = (rgbaValue: string, alpha: number) => {
        const rgbaArray = rgbaValue.split(',');
        if (rgbaArray.length !== 4) {
            return rgbaValue;
        }

        rgbaArray[3] = `${alpha})`;
        return rgbaArray.join();
    };

    private getZonesDataSource = (dataSourceCollection: any) => {
        return dataSourceCollection.features
            .filter((source) => {
                return source._attributes.type === 'zones';
            })
            .map((source) => {
                return {
                    value: source._attributes.name,
                    label: source._attributes.name
                };
            });
    };

    render() {
        if (!this.state.scenarioCollection || !this.state.dataSourceCollection) {
            return <LoadingPage />;
        }

        const routing = this.state.object;
        const alternateRouting = this.state.alternateScenarioRouting;
        const routingId = routing.getId();
        const direction = routing.attributes.departureTimeSecondsSinceMidnight
            ? 'from'
            : routing.attributes.arrivalTimeSecondsSinceMidnight
                ? 'to'
                : null;
        const timeSeconds =
            routing.attributes.departureTimeSecondsSinceMidnight || routing.attributes.arrivalTimeSecondsSinceMidnight;
        const timeStr = timeSeconds ? secondsSinceMidnightToTimeStr(timeSeconds) : '';
        const timeStrWithoutColon = timeStr ? timeStr.replace(':', '') : '';

        const scenarios = this.state.scenarioCollection.features.map((scenario) => {
            return {
                value: scenario.id,
                label: scenario.toString(false)
            };
        });

        const zonesDataSources = this.getZonesDataSource(this.state.dataSourceCollection);

        const accessibilityPolygonCalculationMethods = [
            {
                value: 'buffer',
                label: this.props.t('transit:transitRouting:AccessibilityMapPolygonCalculationMethodBuffer')
            }
        ];

        const hasIsochroneEngine = this.props.availableRoutingCapabilities.some((capability) =>
            capability.methods.includes('isochrone') && capability.modes.includes('walking')
        );
        if (hasIsochroneEngine) {
            accessibilityPolygonCalculationMethods.push({
                value: 'isochrone',
                label: this.props.t('transit:transitRouting:AccessibilityMapPolygonCalculationMethodIsochrone')
            });
        }

        const returnTabContent = (mode: string) => {
            return (
                <React.Fragment>
                    <Collapsible
                        trigger={this.props.t('transit:accessibilityComparison:Colors')}
                        open={true}
                        transitionTime={100}
                    >
                        {mode === 'scenarios' && (
                            <ScenarioModeColorInfo
                                intersectionLocationColor={this.state.intersectionLocationColor}
                                intersectionPolygonColor={this.state.intersectionPolygonColor}
                                comparisonPolygon1Color={this.state.comparisonPolygon1Color}
                                comparisonPolygon2Color={this.state.comparisonPolygon2Color}
                                onPolygonColorChange={this.updatePolygonColor}
                                onPointColorChange={this.updatePointColor}
                            />
                        )}
                        {mode === 'locations' && (
                            <LocationModeColorInfo
                                intersectionPolygonColor={this.state.intersectionPolygonColor}
                                comparisonLocation1Color={this.state.comparisonLocation1Color}
                                comparisonPolygon1Color={this.state.comparisonPolygon1Color}
                                comparisonLocation2Color={this.state.comparisonLocation2Color}
                                comparisonPolygon2Color={this.state.comparisonPolygon2Color}
                                onPolygonColorChange={this.updatePolygonColor}
                                onPointColorChange={this.updatePointColor}
                            />
                        )}
                    </Collapsible>

                    <Collapsible trigger={this.props.t('form:basicFields')} open={true} transitionTime={100}>
                        <div className="tr__form-section">
                            <TimeOfTripComponent
                                departureTimeSecondsSinceMidnight={
                                    this.state.object.attributes.departureTimeSecondsSinceMidnight
                                }
                                arrivalTimeSecondsSinceMidnight={
                                    this.state.object.attributes.arrivalTimeSecondsSinceMidnight
                                }
                                onValueChange={(time, timeType) => {
                                    this.onTripTimeChange(time, timeType, alternateRouting);
                                }}
                            />
                            <InputWrapper
                                smallInput={true}
                                label={this.props.t('transit:transitRouting:AccessibilityMapNumberOfPolygons')}
                                help={this.props.t(
                                    'transit:transitRouting:AccessibilityMapExampleDurationAndNumberOfPolygons'
                                )}
                            >
                                <InputStringFormatted
                                    id={`formFieldTransitAccessibilityMapNumberOfPolygons${routingId}`}
                                    value={routing.get('numberOfPolygons')}
                                    onValueUpdated={(value) =>
                                        this.updateBothRoutingEngines('numberOfPolygons', value, alternateRouting)
                                    }
                                    stringToValue={_toInteger}
                                    valueToString={_toString}
                                    type="number"
                                    min={1}
                                />
                            </InputWrapper>
                            <InputWrapper
                                smallInput={true}
                                label={this.props.t('transit:transitRouting:AccessibilityMapDelta')}
                            >
                                <InputStringFormatted
                                    id={`formFieldTransitAccessibilityMapDelta${routingId}`}
                                    value={routing.get('deltaSeconds')}
                                    onValueUpdated={(value) =>
                                        this.updateBothRoutingEngines('deltaSeconds', value, alternateRouting)
                                    }
                                    stringToValue={minutesToSeconds}
                                    valueToString={(val) => _toString(secondsToMinutes(val))}
                                    type="number"
                                    min={1}
                                    max={MAX_DELTA_MINUTES}
                                />
                            </InputWrapper>
                            <InputWrapper
                                smallInput={true}
                                label={this.props.t('transit:transitRouting:AccessibilityMapDeltaInterval')}
                                help={this.props.t('transit:transitRouting:AccessibilityMapExampleDelta')}
                            >
                                <InputStringFormatted
                                    id={`formFieldTransitAccessibilityMapDeltaInterval${routingId}`}
                                    value={routing.get('deltaIntervalSeconds')}
                                    onValueUpdated={(value) =>
                                        this.updateBothRoutingEngines('deltaIntervalSeconds', value, alternateRouting)
                                    }
                                    stringToValue={minutesToSeconds}
                                    valueToString={(val) => _toString(secondsToMinutes(val))}
                                    type="number"
                                    min={1}
                                    max={MAX_DELTA_INTERVAL_MINUTES}
                                />
                            </InputWrapper>
                            {/* TODO: If we add a new mode, separate the changing sections into different subcomponents to be cleaner. */}
                            {mode === 'scenarios' && (
                                <React.Fragment>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
                                        <InputWrapper
                                            label={this.props.t('transit:transitComparison:ScenarioN', {
                                                scenarioNumber: '1'
                                            })}
                                        >
                                            <InputSelect
                                                id={`formFieldTransitAccessibilityMapScenario1${routingId}`}
                                                value={routing.attributes.scenarioId}
                                                choices={scenarios}
                                                t={this.props.t}
                                                onValueChange={(e) => {
                                                    this.onValueChange('alternateScenario1Id', {
                                                        value: e.target.value
                                                    });
                                                    routing.attributes.scenarioId = e.target.value;
                                                }}
                                            />
                                        </InputWrapper>
                                        <InputWrapper
                                            label={this.props.t('transit:transitComparison:ScenarioN', {
                                                scenarioNumber: '2'
                                            })}
                                        >
                                            <InputSelect
                                                id={`formFieldTransitAccessibilityMapScenario2${routingId}`}
                                                value={alternateRouting.attributes.scenarioId}
                                                choices={scenarios}
                                                t={this.props.t}
                                                onValueChange={(e) => {
                                                    this.onValueChange('alternateScenario2Id', {
                                                        value: e.target.value
                                                    });
                                                    alternateRouting.attributes.scenarioId = e.target.value;
                                                }}
                                            />
                                        </InputWrapper>
                                    </div>
                                    <AccessibilityMapCoordinatesComponent
                                        id={'formFieldTransitAccessibilityMapComparisonLocation'}
                                        locationGeojson={this.state.object.attributes.locationGeojson}
                                        onUpdateCoordinates={this.onUpdateCoordinatesForBothEngines}
                                    />
                                    <InputWrapper label={this.props.t('transit:transitRouting:PlaceName')}>
                                        <InputString
                                            id={`formFieldTransitAccessibilityMapPlaceName${routingId}`}
                                            value={routing.attributes.placeName}
                                            onValueUpdated={(value) =>
                                                this.updateBothRoutingEngines('placeName', value, alternateRouting)
                                            }
                                        />
                                    </InputWrapper>
                                </React.Fragment>
                            )}
                            {mode === 'locations' && (
                                <React.Fragment>
                                    <InputWrapper label={this.props.t('transit:transitRouting:Scenario')}>
                                        <InputSelect
                                            id={`formFieldTransitAccessibilityMapScenario${routingId}`}
                                            value={routing.attributes.scenarioId}
                                            choices={scenarios}
                                            t={this.props.t}
                                            onValueChange={(e) => {
                                                this.onValueChange('scenarioId', { value: e.target.value });
                                                routing.attributes.scenarioId = e.target.value;
                                                alternateRouting.attributes.scenarioId = e.target.value;
                                            }}
                                        />
                                    </InputWrapper>
                                    <AccessibilityMapCoordinatesComponent
                                        id={'formFieldTransitAccessibilityMapComparisonLocation1'}
                                        locationGeojson={this.state.object.attributes.locationGeojson}
                                        onUpdateCoordinates={this.onUpdateCoordinatesForMainRoutingEngine}
                                    />
                                    <InputWrapper label={this.props.t('transit:transitRouting:PlaceNameN', { n: '1' })}>
                                        <InputString
                                            id={`formFieldTransitAccessibilityMapPlace1Name${routingId}`}
                                            value={routing.attributes.placeName}
                                            onValueUpdated={(value) => this.onValueChange('placeName', value)}
                                        />
                                    </InputWrapper>
                                    <br />
                                    <AccessibilityMapCoordinatesComponent
                                        id={'formFieldTransitAccessibilityMapComparisonLocation2'}
                                        locationGeojson={this.state.object.attributes.locationGeojson}
                                        onUpdateCoordinates={this.onUpdateCoordinatesForAlternateRoutingEngine}
                                        locationName={'accessibilityMapLocation2'}
                                    />
                                    <InputWrapper label={this.props.t('transit:transitRouting:PlaceNameN', { n: '2' })}>
                                        <InputString
                                            id={`formFieldTransitAccessibilityMapPlace2Name${routingId}`}
                                            value={alternateRouting.attributes.placeName}
                                            onValueUpdated={(value) => {
                                                this.onValueChange('place2Name', value);
                                                alternateRouting.attributes.placeName = value.value;
                                            }}
                                        />
                                    </InputWrapper>
                                </React.Fragment>
                            )}

                            <TransitRoutingBaseComponent
                                onValueChange={(path, newValue) =>
                                    this.updateBothRoutingEngines(path, newValue, alternateRouting)
                                }
                                attributes={this.state.object.attributes}
                            />
                            <InputWrapper
                                smallInput={true}
                                label={this.props.t('transit:transitRouting:WalkingSpeedKph')}
                            >
                                <InputStringFormatted
                                    id={`formFieldTransitAccessibilityMapWalkingSpeedKph${routingId}`}
                                    value={routing.get('walkingSpeedMps')}
                                    onValueUpdated={(value) =>
                                        this.updateBothRoutingEngines('walkingSpeedMps', value, alternateRouting)
                                    }
                                    stringToValue={(value) =>
                                        !isNaN(parseFloat(value)) ? kphToMps(parseFloat(value)) : null
                                    }
                                    valueToString={(value) =>
                                        _toString(!isNaN(parseFloat(value)) ? roundToDecimals(mpsToKph(value), 1) : '')
                                    }
                                    type="number"
                                    min={MIN_WALKING_SPEED_KPH}
                                    max={MAX_WALKING_SPEED_KPH}
                                />
                            </InputWrapper>
                            {zonesDataSources.length >= 1 && ( // We only want this widget to appear if we have at least one appropriate data source.
                                <InputWrapper
                                    smallInput={true}
                                    label={this.props.t('transit:transitRouting:CalculatePopulation')}
                                >
                                    <InputRadio
                                        id={`formFieldTransitAccessibilityMapCalculatePopulation${routingId}`}
                                        value={routing.attributes.calculatePopulation}
                                        sameLine={true}
                                        disabled={false}
                                        choices={[
                                            {
                                                value: true
                                            },
                                            {
                                                value: false
                                            }
                                        ]}
                                        localePrefix="transit:transitRouting"
                                        t={this.props.t}
                                        isBoolean={true}
                                        onValueChange={(e) =>
                                            this.updateBothRoutingEngines(
                                                'calculatePopulation',
                                                { value: _toBool(e.target.value) },
                                                alternateRouting
                                            )
                                        }
                                    />
                                </InputWrapper>
                            )}
                            {zonesDataSources.length >= 1 && routing.attributes.calculatePopulation && (
                                <InputWrapper label={this.props.t('transit:transitRouting:PopulationDataSourceSelect')}>
                                    <InputSelect
                                        id={`formFieldTransitAccessibilityMapDataSourceSelect${routingId}`}
                                        value={routing.attributes.populationDataSourceName}
                                        choices={zonesDataSources}
                                        t={this.props.t}
                                        onValueChange={(e) =>
                                            this.updateBothRoutingEngines(
                                                'populationDataSourceName',
                                                { value: e.target.value },
                                                alternateRouting
                                            )
                                        }
                                    />
                                </InputWrapper>
                            )}
                            <InputWrapper
                                smallInput={true}
                                label={this.props.t('transit:transitRouting:CalculatePois')}
                            >
                                <InputRadio
                                    id={`formFieldTransitAccessibilityMapCalculatePOIS${routingId}`}
                                    value={routing.attributes.calculatePois}
                                    sameLine={true}
                                    disabled={false}
                                    choices={[
                                        {
                                            value: true
                                        },
                                        {
                                            value: false
                                        }
                                    ]}
                                    localePrefix="transit:transitRouting"
                                    t={this.props.t}
                                    isBoolean={true}
                                    onValueChange={(e) =>
                                        this.updateBothRoutingEngines(
                                            'calculatePois',
                                            { value: _toBool(e.target.value) },
                                            alternateRouting
                                        )
                                    }
                                />
                            </InputWrapper>
                            {accessibilityPolygonCalculationMethods.length >= 1 && (
                                <InputWrapper label={this.props.t('transit:transitRouting:AccessibilityMapPolygonCalculationMethod')}>
                                    <InputSelect
                                        id={`formFieldTransitAccessibilityMapPolygonCalculationMethod${routingId}`}
                                        value={routing.attributes.polygonCalculationMethod}
                                        choices={accessibilityPolygonCalculationMethods}
                                        noBlank={true}
                                        t={this.props.t}
                                        onValueChange={(e) =>
                                            this.updateBothRoutingEngines('polygonCalculationMethod', { value: e.target.value }, alternateRouting)
                                        }
                                    />
                                </InputWrapper>
                            )}
                        </div>
                    </Collapsible>

                    <Collapsible trigger={this.props.t('form:advancedFields')} transitionTime={100}>
                        <div className="tr__form-section">
                            <InputWrapper smallInput={true} label={this.props.t('transit:transitRouting:RoutingPort')}>
                                <InputStringFormatted
                                    id={`formFieldTransitAccessibilityRoutingPort${routingId}`}
                                    value={routing.get('routingPort')}
                                    onValueUpdated={(value) =>
                                        this.updateBothRoutingEngines('routingPort', value, alternateRouting)
                                    }
                                    stringToValue={_toInteger}
                                    valueToString={_toString}
                                />
                            </InputWrapper>
                        </div>
                    </Collapsible>

                    {this.hasInvalidFields() && <FormErrors errors={['main:errors:InvalidFormFields']} />}

                    {this.state.routingErrors && <FormErrors errors={this.state.routingErrors} />}

                    <FormErrors errors={routing.errors} />

                    <div>
                        <div className="tr__form-buttons-container">
                            {this.state.loading && <Loader size={8} color={'#aaaaaa'} loading={true}></Loader>}
                            {this.state.loading && (
                                <Button
                                    iconClass="_icon-alone"
                                    label={this.props.t('main:Cancel')}
                                    onClick={() => {
                                        this.calculateRoutingNonce = new Object();
                                        console.log('Cancelling');
                                        this.setState({ loading: false });
                                    }}
                                />
                            )}
                            <span title={this.props.t('main:Calculate')}>
                                <Button
                                    icon={faCheckCircle}
                                    iconClass="_icon-alone"
                                    label=""
                                    onClick={() => {
                                        routing.validate();
                                        this.validateNumberOfPolygons();
                                        this.setState({ object: routing, alternateScenarioRouting: alternateRouting });
                                        if (routing.isValid && !this.hasInvalidFields()) {
                                            this.calculateRouting();
                                        } else {
                                            this.setState({
                                                object: routing,
                                                alternateScenarioRouting: alternateRouting
                                            });
                                        }
                                    }}
                                />
                            </span>
                        </div>
                    </div>
                    <div className="tr__form-buttons-container">
                        {this.state.geojsonDownloadUrl && (
                            <Button
                                icon={faFileDownload}
                                color="blue"
                                iconClass="_icon"
                                label={this.props.t('main:GeoJSON')}
                                onClick={() => {
                                    DownloadsUtils.downloadJsonFromBlob(
                                        this.state.geojsonDownloadUrl,
                                        `accessibilityMap_${direction}_${routing.get('placeName', '')}${
                                            mode === 'locations' && alternateRouting.attributes.placeName
                                                ? `${routing.attributes.placeName ? '_and_' : ''}${alternateRouting.get('placeName', '')}`
                                                : ''
                                        }_${timeStrWithoutColon}_${moment().format('YYYYMMDD_HHmmss')}.geojson`
                                    );
                                }}
                            />
                        )}
                        {this.state.jsonDownloadUrl && (
                            <Button
                                icon={faFileDownload}
                                color="blue"
                                iconClass="_icon"
                                label={this.props.t('main:JSON')}
                                onClick={() => {
                                    DownloadsUtils.downloadJsonFromBlob(
                                        this.state.jsonDownloadUrl,
                                        `accessibilityMap_${direction}_${routing.get(
                                            'placeName',
                                            ''
                                        )}_${timeStrWithoutColon}_${moment().format('YYYYMMDD_HHmmss')}.json`
                                    );
                                }}
                            />
                        )}
                        {this.state.csvDownloadUrl && (
                            <Button
                                icon={faFileDownload}
                                color="blue"
                                iconClass="_icon"
                                label={this.props.t('main:CSV')}
                                onClick={() => {
                                    DownloadsUtils.downloadCsvFromBlob(
                                        this.state.csvDownloadUrl,
                                        `accessibilityMap_${direction}_${routing.get(
                                            'placeName',
                                            ''
                                        )}_${timeStrWithoutColon}_${moment().format('YYYYMMDD_HHmmss')}.csv`
                                    );
                                }}
                            />
                        )}
                    </div>
                    {this.state.currentPolygons && (
                        <React.Fragment>
                            {this.state.displayMaxTimeSelect && (
                                <InputWrapper label={this.props.t('transit:accessibilityComparison:SelectMaxTime')}>
                                    <InputSelect
                                        id={`formFieldTransitAccessibilityMaxTimeChoice${routingId}`}
                                        value={this.state.selectedMaxTime.toString()}
                                        choices={this.state.possibleMaxTimes}
                                        t={this.props.t}
                                        noBlank={true}
                                        onValueChange={(e) => {
                                            this.setState(
                                                { selectedMaxTime: Number(e.target.value) },
                                                this.toggleMapByMaxTime
                                            );
                                        }}
                                    />
                                </InputWrapper>
                            )}
                            <AccessibilityComparisonStatsComponent
                                accessibilityPolygons={this.state.currentPolygons}
                                mode={mode}
                                color1={this.changeAlphaValue(this.state.comparisonPolygon1Color, 1)}
                                color2={this.changeAlphaValue(this.state.comparisonPolygon2Color, 1)}
                                calculatePopulation={routing.attributes.calculatePopulation}
                            />
                        </React.Fragment>
                    )}
                </React.Fragment>
            );
        };

        return (
            <form id="tr__form-transit-accessibility-map" className="tr__form-transit-accessibility-map apptr__form">
                <h3>{this.props.t('transit:accessibilityComparison:Title')}</h3>
                <br></br>
                <Tabs
                    onSelect={(index, lastIndex, _e) => {
                        if (index !== lastIndex) {
                            const value = comparisonModes[index];
                            this.onValueChange('selectedMode', { value });
                            if (value === 'scenarios') {
                                routing.updatePointColor(this.state.intersectionLocationColor);
                                alternateRouting.updatePointColor(this.state.intersectionLocationColor);
                                if (routing.hasLocation()) {
                                    alternateRouting.setLocation(
                                        routing.attributes.locationGeojson!.geometry.coordinates
                                    );
                                    (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>(
                                        'map.updateLayer',
                                        {
                                            layerName: 'accessibilityMapPoints',
                                            data: routing.locationToGeojson()
                                        }
                                    );
                                }
                            } else if (value === 'locations') {
                                routing.updatePointColor(this.state.comparisonLocation1Color);
                                alternateRouting.updatePointColor(this.state.comparisonLocation2Color);
                                alternateRouting.attributes.scenarioId = routing.attributes.scenarioId;
                                if (routing.hasLocation()) {
                                    alternateRouting.setLocation(
                                        routing.attributes.locationGeojson!.geometry.coordinates,
                                        false,
                                        'accessibilityMapLocation2'
                                    );
                                    (serviceLocator.eventManager as EventManager).emitEvent<MapUpdateLayerEventType>(
                                        'map.updateLayer',
                                        {
                                            layerName: 'accessibilityMapPoints',
                                            data: this.bothLocationsToGeojson()
                                        }
                                    );
                                }
                            }
                        }
                    }}
                >
                    <TabList>
                        <Tab key={comparisonModes[0]}>
                            {this.props.t('transit:accessibilityComparison:ComparisonByScenario')}
                        </Tab>
                        <Tab key={comparisonModes[1]}>
                            {this.props.t('transit:accessibilityComparison:ComparisonByLocation')}
                        </Tab>
                    </TabList>
                    <TabPanel key={comparisonModes[0]}>{returnTabContent(comparisonModes[0])}</TabPanel>
                    <TabPanel key={comparisonModes[1]}>{returnTabContent(comparisonModes[1])}</TabPanel>
                </Tabs>
                {/* TODO: Add batch calculation form */}
            </form>
        );
    }
}

export default withTranslation(['transit', 'main', 'form', 'notifications'])(AccessibilityComparisonForm);
