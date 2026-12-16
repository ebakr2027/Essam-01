

export function handleNavigationTransition(currentState, targetModule, params = null) {
  return {
    active: targetModule,
    navParams: params ? { ...params } : null
  }
}


export function consumeNavigationParams(state) {
  const consumed = state.navParams ? { ...state.navParams } : null
  return {
    nextState: {
      ...state,
      navParams: null
    },
    consumedParams: consumed
  }
}





