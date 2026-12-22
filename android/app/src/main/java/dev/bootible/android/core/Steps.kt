package dev.bootible.android.core

/**
 * Choosing is paged like the PC app, one thing to a page: the account and its
 * saved profiles, each group of apps, the emulators, the options, the device's
 * settings, the person's own projects, the pictures, and saving. Decided here
 * from the catalog so it is tested without a device.
 */

/** The group that gets its page after every other group of apps. */
const val EMULATORS_GROUP = "emulators"

/** One page of choosing. */
sealed interface Step {
    /** What the page is known by: stable while the pages around it change. */
    val key: String

    /** The page's heading. */
    val title: String

    /** Signing in, and the account's saved profiles. */
    data object Account : Step {
        override val key = "account"
        override val title = "Sign in and saved profiles"
    }

    /** One group of the catalog's apps. */
    data class Group(val group: CatalogGroup) : Step {
        override val key: String get() = "group:${group.id}"
        override val title: String get() = group.label
    }

    /** The dual-screen layouts and Android's child-process limit. */
    data object Options : Step {
        override val key = "options"
        override val title = "Dual screen and Android options"
    }

    /** The controller, performance, fan and auto-rotate settings. */
    data object Device : Step {
        override val key = "device"
        override val title = "Device settings"
    }

    /** The person's own projects for Obtainium to follow. */
    data object Links : Step {
        override val key = "links"
        override val title = "More apps from GitHub or GitLab"
    }

    /** The pictures a saved profile keeps for Cocoon's two screens. */
    data object Personalise : Step {
        override val key = "personalise"
        override val title = "Personalise"
    }

    /** Keeping what was chosen in the account: over the loaded profile, or as a new one. */
    data object Save : Step {
        override val key = "save"
        override val title = "Save your choices"
    }
}

/**
 * The pages, in order. `twoScreens`: the second screen holds the account and its
 * saved profiles for as long as choosing lasts, so the pages leave it out.
 */
fun setupSteps(catalog: Catalog, twoScreens: Boolean): List<Step> {
    val (emulators, others) = catalog.groups.partition { it.id == EMULATORS_GROUP }
    return listOfNotNull(Step.Account.takeUnless { twoScreens }) +
        (others + emulators).map { Step.Group(it) } +
        Step.Options +
        Step.Device +
        Step.Links +
        Step.Personalise +
        Step.Save
}

/** The page to be on once the pages have changed (a second screen came or went):
 *  the same one when it is still there, else the first. */
fun stepAfter(steps: List<Step>, key: String): Step = steps.firstOrNull { it.key == key } ?: steps.first()
